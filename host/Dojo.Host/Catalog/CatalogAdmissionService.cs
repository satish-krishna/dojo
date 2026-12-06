using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Dojo.Host.Events;
using Dojo.Host.Gate;
using Dojo.Host.Options;
using Dojo.Host.Shokunin;
using Microsoft.Extensions.Options;
using Shokunin.Modules.Definitions.Domain;
using Shokunin.Statecharts.Durable;
using Shokunin.Statecharts.Runtime;

namespace Dojo.Host.Catalog;

/// <summary>
/// Admission to the agent catalog: the Gate's first parent. Each agent has a <c>dojo-catalog-entry</c> statechart entity
/// that records where it stands. A proposed change (admit, update or retire) is a draft held in that entity's data and
/// hashed, with a Gate item opened as the entity's child; the entity waits on that child and moves on only when the
/// person approves and the change is applied, or goes back where it was when the item is rejected or withdrawn. The
/// catalog itself stays a folder of JSON files (<see cref="CatalogFolder"/>), written by the Gate's effect, or by a pull
/// from the catalog's upstream, whose own review the person trusts (<see cref="SyncFromUpstreamAsync"/>). Each pull is
/// kept in the entity's data (<c>pulls</c>) with the file's link and hash, so the agent's history shows where it came from.
/// </summary>
public sealed class CatalogAdmissionService(
    IServiceScopeFactory scopeFactory,
    GateService gate,
    EventRelayHub eventRelay,
    IOptions<DojoHostOptions> hostOptions,
    IHostEnvironment environment)
{
    public const string ModuleId = "catalog";
    public const string ResourceType = "agent";
    public const string DefinitionId = "dojo-catalog-entry";
    public const string EntityType = "dojo-catalog-entry";
    public const string EntityPrefix = "dojo-catalog-";

    public const string Unlisted = "unlisted";
    public const string Proposed = "proposed";
    public const string Admitted = "admitted";
    public const string ChangePending = "change_pending";
    public const string Retired = "retired";

    private const string GateChildren = "children.byType.\\\"dojo-gate-submission\\\".byState";
    private const string AppliedGuard = $"({GateChildren}.applied || `0`) > data.pending.appliedBefore";
    private const string ClosedGuard = $"sum([{GateChildren}.rejected || `0`, {GateChildren}.withdrawn || `0`]) > data.pending.closedBefore";

    public const string StatechartJson = $$"""
        {
          "entityType": "dojo-catalog-entry",
          "version": 2,
          "metadata": {
            "displayName": "Agent catalog entry",
            "description": "Platform statechart: an agent enters, changes or leaves the catalog through a Gate item the person approves, or by a pull from the catalog's trusted upstream.",
            "category": "Platform",
            "tags": ["platform", "catalog", "gate"]
          },
          "initial": "unlisted",
          "states": {
            "unlisted": {
              "on": {
                "catalog.propose": [{ "to": "proposed" }],
                "catalog.adopt": [{ "when": "data.adopted == 'retired'", "to": "retired" }, { "to": "admitted" }],
                "catalog.sync": [{ "when": "data.syncTo == 'retired'", "to": "retired" }, { "to": "admitted" }]
              }
            },
            "proposed": {
              "on": {
                "child.changed": [
                  { "when": "{{AppliedGuard}}", "to": "admitted" },
                  { "when": "{{ClosedGuard}} && data.pending.from == 'retired'", "to": "retired" },
                  { "when": "{{ClosedGuard}}", "to": "unlisted" }
                ],
                "catalog.revise": [{ "to": "proposed" }],
                "catalog.cancel": [{ "when": "data.pending.from == 'retired'", "to": "retired" }, { "to": "unlisted" }]
              }
            },
            "admitted": {
              "on": {
                "catalog.propose": [{ "to": "change_pending" }],
                "catalog.sync": [{ "when": "data.syncTo == 'retired'", "to": "retired" }, { "to": "admitted" }]
              }
            },
            "change_pending": {
              "on": {
                "child.changed": [
                  { "when": "{{AppliedGuard}} && data.pending.action == 'retire'", "to": "retired" },
                  { "when": "{{AppliedGuard}}", "to": "admitted" },
                  { "when": "{{ClosedGuard}}", "to": "admitted" }
                ],
                "catalog.revise": [{ "to": "change_pending" }],
                "catalog.cancel": [{ "to": "admitted" }]
              }
            },
            "retired": {
              "on": {
                "catalog.propose": [{ "to": "proposed" }],
                "catalog.sync": [{ "when": "data.syncTo == 'retired'", "to": "retired" }, { "to": "admitted" }]
              }
            }
          }
        }
        """;

    /// <summary>How many pulls an agent's history keeps; older ones stay in the entity's transition log.</summary>
    public const int PullHistoryLimit = 50;

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly SemaphoreSlim _initLock = new(1, 1);
    private volatile bool _initialized;
    private int _definitionVersion;

    /// <summary>The catalog folder, or null when this host has none configured.</summary>
    public CatalogFolder? Folder { get; } = ResolveFolder(hostOptions.Value.AgentCatalog.Path, environment);

    /// <summary>Admission needs the embedded engine (the entry's statechart and its Gate child) and a catalog folder.</summary>
    public string? Unavailable =>
        !hostOptions.Value.Shokunin.IsEmbedded ? "Catalog admission needs the embedded workflow engine."
        : Folder is null ? "No agent catalog folder is configured (Host:AgentCatalog:Path)."
        : null;

    public static string EntityIdFor(string entryId) => EntityPrefix + entryId;

    public async Task InitializeAsync(CancellationToken cancellationToken = default)
    {
        if (_initialized)
        {
            return;
        }

        await _initLock.WaitAsync(cancellationToken);
        try
        {
            if (_initialized)
            {
                return;
            }

            using var scope = scopeFactory.CreateScope();
            var published = await scope.ServiceProvider.GetRequiredService<DefinitionPublisher>().Publish(
                new DefinitionDraft(DefinitionId, DefinitionKind.Statechart, StatechartJson, ShokuninGateStore.SystemActor),
                cancellationToken);
            if (!published.IsSuccess || published.Value is null)
            {
                throw new InvalidOperationException($"Failed to register platform statechart '{DefinitionId}': {published.Error?.Message}");
            }

            _definitionVersion = published.Value.Record.Version;
            _initialized = true;
        }
        finally
        {
            _initLock.Release();
        }
    }

    public async Task<IReadOnlyList<CatalogEntryView>> ListAsync(CancellationToken cancellationToken)
    {
        if (Folder is null)
        {
            return [];
        }

        var ids = new SortedSet<string>(Folder.Ids(), StringComparer.Ordinal);
        if (hostOptions.Value.Shokunin.IsEmbedded)
        {
            await InitializeAsync(cancellationToken);
            using var scope = scopeFactory.CreateScope();
            var query = scope.ServiceProvider.GetRequiredService<IEntityQuery>();
            EntityKey? after = null;
            do
            {
                var page = await query.Query(
                    new EntityQuery(EntityType, null, null, EntitySort.CreatedUtc, SortOrder.Asc, after, 200, null),
                    cancellationToken);
                foreach (var entity in page.Items)
                {
                    if (entity.Data["entryId"]?.GetValue<string>() is { } entryId)
                    {
                        ids.Add(entryId);
                    }
                }

                after = page.Items.Count == 0 ? null : page.Next;
            }
            while (after is not null);
        }

        var views = new List<CatalogEntryView>();
        foreach (var id in ids)
        {
            if (await GetAsync(id, cancellationToken) is { } view)
            {
                views.Add(view);
            }
        }

        return views;
    }

    public async Task<CatalogEntryView?> GetAsync(string entryId, CancellationToken cancellationToken)
    {
        if (Folder is null || !CatalogEntryRules.IsValidId(entryId))
        {
            return null;
        }

        var file = Folder.Read(entryId);
        var entity = hostOptions.Value.Shokunin.IsEmbedded ? await LoadAsync(entryId, cancellationToken) : null;
        if (file is null && entity is null)
        {
            return null;
        }

        var status = entity?.State ?? (file?.State == CatalogFileState.Retired ? Retired : Admitted);
        var pending = entity is not null && entity.State is Proposed or ChangePending
            ? entity.Data["pending"].Deserialize<CatalogPendingChange>(JsonOptions)
            : null;
        var latest = entity is null ? null : await LatestGateItemAsync(entity.Id, cancellationToken);
        var pulls = entity?.Data["pulls"] is JsonArray recorded ? recorded.Deserialize<List<CatalogUpstreamPull>>(JsonOptions) : null;
        return new CatalogEntryView(entryId, status, file?.Entry, pending, latest?.GateItemId, latest?.Status, pulls);
    }

    public async Task<CatalogProposalOutcome> ProposeAsync(
        string entryId,
        CatalogProposalRequest request,
        GateActor actor,
        CancellationToken cancellationToken)
    {
        if (Unavailable is { } unavailable)
        {
            return CatalogProposalOutcome.Fail(unavailable, 503);
        }

        if (!CatalogEntryRules.IsValidId(entryId))
        {
            return CatalogProposalOutcome.Fail("An entry id is lowercase words joined by hyphens, at most 64 characters.", 400);
        }

        var action = (request.Action ?? string.Empty).Trim().ToLowerInvariant();
        if (action is not (CatalogEntryRules.ActionAdmit or CatalogEntryRules.ActionUpdate or CatalogEntryRules.ActionRetire))
        {
            return CatalogProposalOutcome.Fail("action must be 'admit', 'update' or 'retire'.", 400);
        }

        var entry = action == CatalogEntryRules.ActionRetire ? null : request.Entry;
        if (action != CatalogEntryRules.ActionRetire && CatalogEntryRules.Validate(entry, entryId) is { } invalid)
        {
            return CatalogProposalOutcome.Fail(invalid, 400);
        }

        if (GatePolicy.ValidateEvidence(request.Evidence) is { } evidenceError)
        {
            return CatalogProposalOutcome.Fail(evidenceError, 400);
        }

        await InitializeAsync(cancellationToken);
        var entity = await LoadOrCreateAsync(entryId, cancellationToken);
        var file = Folder!.Read(entryId);
        var draftHash = CatalogEntryRules.DraftHash(action, entry, entryId);
        var draftRef = $"catalog-draft-{entryId}-{draftHash[7..19]}";
        var now = DateTimeOffset.UtcNow.ToString("O");
        var pending = new CatalogPendingChange(action, entry, draftRef, draftHash, request.Note, actor.Subject, now);

        if (entity.State is Proposed or ChangePending)
        {
            return await ReviseAsync(entity, entryId, pending, file, request, actor, cancellationToken);
        }

        var allowed = entity.State switch
        {
            Unlisted or Retired => action == CatalogEntryRules.ActionAdmit,
            Admitted => action is CatalogEntryRules.ActionUpdate or CatalogEntryRules.ActionRetire,
            _ => false,
        };
        if (!allowed)
        {
            var hint = entity.State == Admitted ? "propose 'update' or 'retire'" : "propose 'admit'";
            return CatalogProposalOutcome.Fail($"Agent '{entryId}' is {entity.State.Replace('_', ' ')}, so {hint}.", 409);
        }

        if (action == CatalogEntryRules.ActionUpdate && file?.Entry is { } current &&
            CatalogEntryRules.Canonical(current) == CatalogEntryRules.Canonical(entry!))
        {
            return CatalogProposalOutcome.Fail($"The entry is the same as the one in the catalog, so there is nothing to approve.", 409);
        }

        var children = await gate.ListAsync(new GateListQuery(null, 200, null, entity.Id), cancellationToken);
        var pendingNode = PendingNode(pending);
        pendingNode["appliedBefore"] = children.Items.Count(c => c.Status == GateLifecycle.Applied);
        pendingNode["closedBefore"] = children.Items.Count(c => c.Status is GateLifecycle.Rejected or GateLifecycle.Withdrawn);
        pendingNode["from"] = entity.State;

        var moved = await DispatchAsync(entity, "catalog.propose", new JsonObject { ["pending"] = pendingNode }, actor.Subject);
        if (moved is not DispatchOutcome.Transitioned)
        {
            return CatalogProposalOutcome.Fail($"Agent '{entryId}' changed while this was being sent; try again.", 409);
        }

        var proposal = new GateProposalRequest(
            ModuleId: ModuleId,
            ResourceType: ResourceType,
            ResourceId: entryId,
            Action: GateAction(action),
            Title: Title(action, entryId, entry ?? file?.Entry),
            Summary: request.Note ?? Summary(action, entry ?? file?.Entry),
            DraftRef: draftRef,
            DraftHash: draftHash,
            Preview: Preview(action, entryId, entry, file?.Entry),
            ContextRefs: Sources(entry ?? file?.Entry),
            WorkflowId: null,
            IdempotencyKey: $"catalog:{entryId}:{entity.Seq + 1}")
        {
            Evidence = request.Evidence,
            ParentId = entity.Id,
        };

        var submitted = await gate.SubmitAsync(proposal, actor.Subject, actor.Name, cancellationToken);
        if (submitted.Record is null)
        {
            // Put the entry back where it was, so it is not left waiting on a Gate item that does not exist.
            if (await LoadAsync(entryId, cancellationToken) is { } waiting)
            {
                await DispatchAsync(waiting, "catalog.cancel", new JsonObject(), ShokuninGateStore.SystemActor);
            }

            return CatalogProposalOutcome.Fail(submitted.Error ?? "The Gate refused the proposal.", submitted.StatusCode);
        }

        return new CatalogProposalOutcome(await GetAsync(entryId, cancellationToken), submitted.Record, null, 202);
    }

    /// <summary>
    /// Applies a change the person approved, from inside the Gate item's <c>applying</c> state. The entry must still be
    /// waiting on exactly this draft; otherwise (the proposal was closed, or the entry was revised since) the effect fails
    /// and says so, and nothing in the catalog changes.
    /// </summary>
    public async Task<bool> ApplyApprovedEffectAsync(GateEffectCallbackPayload payload, CancellationToken cancellationToken)
    {
        if (Unavailable is { } unavailable)
        {
            throw new InvalidOperationException(unavailable);
        }

        var parentId = gate.Find(payload.GateItemId)?.Proposal.ParentId;
        EntityInstance? entity = null;
        if (parentId is not null && parentId.StartsWith(EntityPrefix, StringComparison.Ordinal))
        {
            entity = await LoadAsync(parentId[EntityPrefix.Length..], cancellationToken);
        }

        var pending = entity is not null && entity.State is Proposed or ChangePending
            ? entity.Data["pending"].Deserialize<CatalogPendingChange>(JsonOptions)
            : null;
        if (entity is null || pending is null || !string.Equals(pending.DraftHash, payload.DraftHash, StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                "This catalog proposal is no longer the change the agent's entry is waiting for, so nothing was written. Propose the change again.");
        }

        var entryId = entity.Data["entryId"]!.GetValue<string>();
        Folder!.Apply(pending.Action, entryId, pending.Entry);
        eventRelay.Publish(new ServerEventEnvelope(
            Type: "catalog.entry.changed",
            SourceModule: ModuleId,
            Payload: new { entryId, action = pending.Action, version = pending.Entry?.Version, approvedBy = payload.ApprovedBySubject }));
        return true;
    }

    /// <summary>
    /// Copies one change from the catalog's upstream straight into the catalog, without a Gate item: the person chose the
    /// upstream and trusts its own review. The agent's statechart moves to where the upstream puts it, and the pull (the
    /// file's link and sha256, the revision and the upstream's evidence) is appended to the agent's history. An agent that
    /// waits on a change in the Gate is left alone. Returns null on success, or why nothing was written.
    /// </summary>
    public async Task<string?> SyncFromUpstreamAsync(
        string entryId,
        string action,
        CatalogEntry? entry,
        CatalogUpstreamPull pull,
        CancellationToken cancellationToken)
    {
        if (Unavailable is { } unavailable)
        {
            return unavailable;
        }

        if (action != CatalogEntryRules.ActionRetire && CatalogEntryRules.Validate(entry, entryId) is { } invalid)
        {
            return invalid;
        }

        await InitializeAsync(cancellationToken);
        var entity = await LoadOrCreateAsync(entryId, cancellationToken);
        if (entity.State is Proposed or ChangePending)
        {
            return $"Agent '{entryId}' waits on a change in the Gate; decide that one first.";
        }

        var pulls = entity.Data["pulls"] is JsonArray recorded ? (JsonArray)recorded.DeepClone() : [];
        pulls.Add(JsonSerializer.SerializeToNode(pull, JsonOptions));
        while (pulls.Count > PullHistoryLimit)
        {
            pulls.RemoveAt(0);
        }

        var syncTo = action == CatalogEntryRules.ActionRetire ? Retired : Admitted;
        var moved = await DispatchAsync(entity, "catalog.sync", new JsonObject { ["syncTo"] = syncTo, ["pulls"] = pulls }, pull.PulledBy);
        if (moved is not DispatchOutcome.Transitioned)
        {
            return entity.DefinitionVersion < _definitionVersion
                ? $"Agent '{entryId}' was recorded before upstream pulls existed, so its record cannot take one. Propose the change through the Gate instead."
                : $"Agent '{entryId}' changed while this was being pulled; pull again.";
        }

        Folder!.Apply(action, entryId, entry);
        eventRelay.Publish(new ServerEventEnvelope(
            Type: "catalog.entry.changed",
            SourceModule: ModuleId,
            Payload: new { entryId, action, version = entry?.Version, pulledFrom = pull.Source, revision = pull.Revision }));
        return null;
    }

    private async Task<CatalogProposalOutcome> ReviseAsync(
        EntityInstance entity,
        string entryId,
        CatalogPendingChange pending,
        (CatalogEntry Entry, CatalogFileState State)? file,
        CatalogProposalRequest request,
        GateActor actor,
        CancellationToken cancellationToken)
    {
        var current = entity.Data["pending"].Deserialize<CatalogPendingChange>(JsonOptions);
        var latest = await LatestGateItemAsync(entity.Id, cancellationToken);
        if (current is null || latest is null || latest.Status != GateLifecycle.Declined)
        {
            return CatalogProposalOutcome.Fail(
                $"Agent '{entryId}' is already waiting on Gate item {latest?.GateItemId}. Propose again once it is decided, or revise it after it is sent back.",
                409);
        }

        if (pending.Action != current.Action)
        {
            return CatalogProposalOutcome.Fail($"The proposal that was sent back is '{current.Action}', so a revision must be '{current.Action}' too.", 409);
        }

        var revised = await gate.ReviseAsync(
            latest.GateItemId,
            new GateRevisionRequest(
                pending.DraftRef,
                pending.DraftHash,
                request.Note ?? Summary(pending.Action, pending.Entry ?? file?.Entry),
                Preview(pending.Action, entryId, pending.Entry, file?.Entry),
                request.Evidence,
                request.Note),
            actor,
            cancellationToken);
        if (revised.Record is null)
        {
            return CatalogProposalOutcome.Fail(revised.Error ?? "The Gate refused the revision.", revised.StatusCode);
        }

        var node = (JsonObject)entity.Data["pending"]!.DeepClone();
        foreach (var (key, value) in PendingNode(pending))
        {
            node[key] = value?.DeepClone();
        }

        await DispatchAsync(entity, "catalog.revise", new JsonObject { ["pending"] = node }, actor.Subject);
        return new CatalogProposalOutcome(await GetAsync(entryId, cancellationToken), revised.Record, null, 202);
    }

    private async Task<EntityInstance> LoadOrCreateAsync(string entryId, CancellationToken cancellationToken)
    {
        if (await LoadAsync(entryId, cancellationToken) is { } existing)
        {
            return existing;
        }

        var id = EntityIdFor(entryId);
        using (var scope = scopeFactory.CreateScope())
        {
            try
            {
                await scope.ServiceProvider.GetRequiredService<IStatechartDispatcher>().Create(
                    id, DefinitionId, _definitionVersion, new JsonObject { ["entryId"] = entryId, ["pending"] = null }, null);
            }
            catch (ConcurrencyException)
            {
                // Someone else created it first; read theirs.
            }
        }

        var created = await LoadAsync(entryId, cancellationToken)
            ?? throw new InvalidOperationException($"Catalog entity '{id}' was created but could not be read.");

        // An agent already in the folder (committed to the catalog repository by hand) starts where the folder says.
        if (created.State == Unlisted && Folder!.Read(entryId) is { } file)
        {
            var adopted = file.State == CatalogFileState.Retired ? Retired : Admitted;
            await DispatchAsync(created, "catalog.adopt", new JsonObject { ["adopted"] = adopted }, ShokuninGateStore.SystemActor);
            created = await LoadAsync(entryId, cancellationToken) ?? created;
        }

        return created;
    }

    private async Task<EntityInstance?> LoadAsync(string entryId, CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken);
        using var scope = scopeFactory.CreateScope();
        var entity = scope.ServiceProvider.GetRequiredService<IEntityStore>().Load(EntityIdFor(entryId));
        return entity is not null && string.Equals(entity.EntityType, EntityType, StringComparison.Ordinal) ? entity : null;
    }

    private async Task<DispatchOutcome> DispatchAsync(EntityInstance entity, string name, JsonObject payload, string by)
    {
        using var scope = scopeFactory.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<IStatechartDispatcher>().Dispatch(
            entity.Id,
            new StateEvent(name, payload, By: by, ArmedSeq: entity.Seq));
    }

    private async Task<GateSubmissionRecord?> LatestGateItemAsync(string entityId, CancellationToken cancellationToken) =>
        (await gate.ListAsync(new GateListQuery(null, 1, null, entityId), cancellationToken)).Items.FirstOrDefault();

    private static JsonObject PendingNode(CatalogPendingChange pending) =>
        (JsonObject)JsonSerializer.SerializeToNode(pending, JsonOptions)!;

    private static string GateAction(string action) => action switch
    {
        CatalogEntryRules.ActionAdmit => "create",
        CatalogEntryRules.ActionRetire => "delete",
        _ => "update",
    };

    private static string Title(string action, string entryId, CatalogEntry? entry)
    {
        var name = entry?.Name ?? entryId;
        return action switch
        {
            CatalogEntryRules.ActionAdmit => $"Admit agent '{name}' to the catalog",
            CatalogEntryRules.ActionRetire => $"Retire agent '{name}' from the catalog",
            _ => $"Update agent '{name}' to {entry?.Version}",
        };
    }

    private static string Summary(string action, CatalogEntry? entry) => action switch
    {
        CatalogEntryRules.ActionRetire => "Moves the agent out of the catalog. Runs already started keep their copy.",
        _ => entry?.Summary ?? string.Empty,
    };

    private static GatePreview Preview(string action, string entryId, CatalogEntry? entry, CatalogEntry? current)
    {
        if (action == CatalogEntryRules.ActionUpdate && current is not null && entry is not null)
        {
            var diff = LineDiff($"entries/{entryId}.json", CatalogEntryRules.Canonical(current), CatalogEntryRules.Canonical(entry));
            return new GatePreview("diff", JsonSerializer.SerializeToElement(diff, JsonOptions));
        }

        var shown = entry ?? current;
        var markdown = new StringBuilder();
        markdown.Append(CultureInfo.InvariantCulture, $"## {Title(action, entryId, shown)}\n\n");
        if (shown is not null)
        {
            markdown.Append(CultureInfo.InvariantCulture, $"{shown.Summary}\n\n");
            markdown.Append(CultureInfo.InvariantCulture, $"- **Version:** {shown.Version}\n- **Owner:** {shown.Owner.Name}\n");
            if (shown.Plugin is { } plugin)
            {
                markdown.Append(CultureInfo.InvariantCulture, $"- **Ships as plugin:** {Pinned(plugin.Source, plugin.Ref)}\n");
            }

            if (shown.Skills is { Count: > 0 } skills)
            {
                markdown.Append("\n### Skills\n\n");
                foreach (var skill in skills)
                {
                    markdown.Append(CultureInfo.InvariantCulture, $"- **{skill.Name}** from {Pinned(skill.Source, skill.Ref)}\n");
                }
            }

            if (shown.McpServers is { Count: > 0 } servers)
            {
                markdown.Append("\n### MCP servers\n\n");
                foreach (var server in servers)
                {
                    var tools = server.Tools is { Count: > 0 } allowed ? string.Join(", ", allowed.Select(t => $"`{t}`")) : "all tools";
                    markdown.Append(CultureInfo.InvariantCulture, $"- **{server.Name}** ({server.Transport}) from {Pinned(server.Source, server.Ref)}: {tools}");
                    if (server.Env is { Count: > 0 } env)
                    {
                        markdown.Append(CultureInfo.InvariantCulture, $"; needs {string.Join(", ", env.Select(e => $"`{e}`"))}");
                    }

                    markdown.Append('\n');
                }
            }
        }

        return new GatePreview("markdown", JsonSerializer.SerializeToElement(markdown.ToString(), JsonOptions));
    }

    /// <summary>Where each part of the agent comes from, so the Gate item names what the person is letting in.</summary>
    private static IReadOnlyList<string>? Sources(CatalogEntry? entry)
    {
        if (entry is null)
        {
            return null;
        }

        var sources = (entry.Skills ?? []).Select(s => s.Source)
            .Concat((entry.McpServers ?? []).Select(s => s.Source))
            .Concat(entry.Plugin is { } plugin ? [plugin.Source] : [])
            .Distinct(StringComparer.Ordinal)
            .ToList();
        return sources.Count == 0 ? null : sources;
    }

    private static string Pinned(string source, string? pin) => pin is null ? $"`{source}`" : $"`{source}` at `{pin}`";

    /// <summary>A whole-file unified diff of two small texts, by longest common subsequence of lines.</summary>
    private static string LineDiff(string path, string before, string after)
    {
        var a = before.TrimEnd('\n').Split('\n');
        var b = after.TrimEnd('\n').Split('\n');
        var lcs = new int[a.Length + 1, b.Length + 1];
        for (var i = a.Length - 1; i >= 0; i--)
        {
            for (var j = b.Length - 1; j >= 0; j--)
            {
                lcs[i, j] = a[i] == b[j] ? lcs[i + 1, j + 1] + 1 : Math.Max(lcs[i + 1, j], lcs[i, j + 1]);
            }
        }

        var lines = new List<string> { $"--- a/{path}", $"+++ b/{path}", $"@@ -1,{a.Length} +1,{b.Length} @@" };
        int x = 0, y = 0;
        while (x < a.Length || y < b.Length)
        {
            if (x < a.Length && y < b.Length && a[x] == b[y])
            {
                lines.Add(" " + a[x++]);
                y++;
            }
            else if (y < b.Length && (x == a.Length || lcs[x, y + 1] >= lcs[x + 1, y]))
            {
                lines.Add("+" + b[y++]);
            }
            else
            {
                lines.Add("-" + a[x++]);
            }
        }

        return string.Join('\n', lines);
    }

    private static CatalogFolder? ResolveFolder(string? configured, IHostEnvironment environment)
    {
        if (string.IsNullOrWhiteSpace(configured))
        {
            return null;
        }

        var path = Path.IsPathRooted(configured) ? configured : Path.GetFullPath(Path.Combine(environment.ContentRootPath, configured));
        return new CatalogFolder(path);
    }
}
