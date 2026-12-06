using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Dojo.Host.Gate;
using Dojo.Host.Options;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Shokunin.Modules.Definitions.Domain;
using Shokunin.Statecharts.Durable;
using Shokunin.Statecharts.Runtime;

namespace Dojo.Host.Shokunin;

/// <summary>
/// Durable <see cref="IGateStore"/> on the embedded engine. Each proposal is a <c>dojo-gate-submission</c> statechart entity
/// whose id comes from its idempotency key, so the engine's own store refuses a duplicate. Version 2 of the statechart
/// carries the whole lifecycle (<see cref="GateLifecycle"/>); an approved change is delivered by the <c>applying</c>
/// state's activity, the <c>dojo-gate-apply-effect</c> workflow, with bounded retries. Events carry only what they add,
/// and the audit trail is read from the engine's append-only transition log. Items filed under version 1 finish on it.
/// </summary>
public sealed class ShokuninGateStore(
    IServiceScopeFactory scopeFactory,
    GateEffectExecutor effects,
    IOptions<DojoHostOptions> hostOptions) : IGateStore
{
    public const string GateDefinitionId = "dojo-gate-submission";
    public const string GateEntityType = "dojo-gate-submission";
    public const string EffectWorkflowId = "dojo-gate-apply-effect";
    public const string EffectStepType = "dojo-gate-effect";
    public const string SystemActor = "system:gate-dispatcher";

    private const int LifecycleVersion = 2;

    public const string GateStatechartJson = """
        {
          "entityType": "dojo-gate-submission",
          "version": 2,
          "metadata": {
            "displayName": "Gate Submission",
            "description": "Platform statechart for gated proposals: the person approves, declines, rejects or reopens; the approved change is applied with bounded retries.",
            "category": "Platform",
            "tags": ["platform", "gate"]
          },
          "initial": "awaiting_approval",
          "states": {
            "awaiting_approval": {
              "on": {
                "gate.approve": [{ "to": "applying" }],
                "gate.decline": [{ "to": "declined" }],
                "gate.reject": [{ "to": "rejected" }],
                "gate.withdraw": [{ "to": "withdrawn" }]
              }
            },
            "declined": {
              "on": {
                "gate.revise": [{ "to": "awaiting_approval" }],
                "gate.reopen": [{ "to": "awaiting_approval" }]
              }
            },
            "rejected": {
              "on": {
                "gate.reopen": [{ "to": "awaiting_approval" }]
              }
            },
            "applying": {
              "activity": "dojo-gate-apply-effect",
              "on": {
                "gate.effect.applied": [{ "to": "applied" }],
                "activity.failed": [{ "to": "effect_failed" }]
              }
            },
            "effect_failed": {
              "on": {
                "gate.retry_effect": [{ "to": "applying" }]
              }
            },
            "applied": { "terminal": true },
            "withdrawn": { "terminal": true }
          }
        }
        """;

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly SemaphoreSlim _initLock = new(1, 1);
    private volatile bool _initialized;
    private int _definitionVersion;

    /// <summary>The effect workflow: one step that delivers the change, retried on failure, then failing the activity.</summary>
    public static string EffectWorkflowJson(GateOptions options)
    {
        var interval = TimeSpan.TryParse(options.EffectRetryInterval, CultureInfo.InvariantCulture, out var parsed) && parsed > TimeSpan.Zero
            ? parsed
            : TimeSpan.FromSeconds(5);
        var retries = Math.Clamp(options.EffectMaxRetries, 0, 20);
        return $$"""
            {
              "id": "{{EffectWorkflowId}}",
              "version": 1,
              "metadata": {
                "displayName": "Apply approved change",
                "description": "Platform activity: delivers a change the person approved to the module that owns it.",
                "category": "Platform",
                "emittedEvents": [
                  { "event": "{{GateLifecycle.EffectAppliedEvent}}", "description": "The module accepted the change." }
                ]
              },
              "steps": [
                {
                  "id": "deliver",
                  "stepType": "{{EffectStepType}}",
                  "inputPath": "$",
                  "onError": { "behavior": "retry", "retryInterval": "{{interval.ToString("c", CultureInfo.InvariantCulture)}}", "maxRetries": {{retries}}, "onExhausted": "terminate" }
                }
              ]
            }
            """;
    }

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
            var publisher = scope.ServiceProvider.GetRequiredService<DefinitionPublisher>();

            // The activity first: the statechart names it.
            var workflow = await publisher.Publish(
                new DefinitionDraft(EffectWorkflowId, DefinitionKind.Workflow, EffectWorkflowJson(hostOptions.Value.Gate), SystemActor),
                cancellationToken);
            if (!workflow.IsSuccess)
            {
                throw new InvalidOperationException($"Failed to register platform workflow '{EffectWorkflowId}': {workflow.Error?.Message}");
            }

            var published = await publisher.Publish(
                new DefinitionDraft(GateDefinitionId, DefinitionKind.Statechart, GateStatechartJson, SystemActor),
                cancellationToken);
            if (!published.IsSuccess || published.Value is null)
            {
                throw new InvalidOperationException($"Failed to register platform statechart '{GateDefinitionId}': {published.Error?.Message}");
            }

            _definitionVersion = published.Value.Record.Version;
            _initialized = true;
        }
        finally
        {
            _initLock.Release();
        }
    }

    public async Task<GateSubmitOutcome> SubmitAsync(
        GateProposalRequest proposal,
        string actorSubject,
        string actorName,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken);
        var id = GateItemIds.FromIdempotencyKey(proposal.IdempotencyKey);

        if (Find(id) is { } existing)
        {
            return Repeat(existing, proposal);
        }

        if (proposal.ParentId is { } parentId)
        {
            using var parentScope = scopeFactory.CreateScope();
            var parent = parentScope.ServiceProvider.GetRequiredService<IEntityStore>().Load(parentId);
            if (parent is null)
            {
                return new GateSubmitOutcome(null, false, $"Entity '{parentId}' was not found, so no Gate item can belong to it.", 404);
            }

            if (IsGateEntity(parent))
            {
                return new GateSubmitOutcome(null, false, "A Gate item cannot belong to another Gate item.", 400);
            }
        }

        var submittedAt = DateTimeOffset.UtcNow.ToString("O");
        var data = new JsonObject
        {
            ["lifecycle"] = LifecycleVersion,
            ["proposal"] = JsonSerializer.SerializeToNode(proposal, JsonOptions),
            ["submittedBy"] = new JsonObject { ["subject"] = actorSubject, ["name"] = actorName },
            ["submittedAt"] = submittedAt,
            ["revision"] = 1,
            ["revisions"] = new JsonObject
            {
                ["1"] = JsonSerializer.SerializeToNode(
                    new GateRevisionRecord(1, proposal.DraftRef, proposal.DraftHash, proposal.Summary, proposal.Evidence, actorSubject, actorName, submittedAt, null),
                    JsonOptions),
            },
            ["decision"] = null,
            ["effect"] = null,
            ["notes"] = new JsonObject(),
        };

        try
        {
            using var scope = scopeFactory.CreateScope();
            var dispatcher = scope.ServiceProvider.GetRequiredService<IStatechartDispatcher>();
            await dispatcher.Create(id, GateDefinitionId, _definitionVersion, data, proposal.ParentId);
        }
        catch (ConcurrencyException)
        {
            // Another caller filed the same key first; the store is the referee.
            var winner = Find(id) ?? throw new InvalidOperationException($"Submission '{id}' exists but could not be read.");
            return Repeat(winner, proposal);
        }

        var created = Find(id) ?? throw new InvalidOperationException($"Submission '{id}' was created but could not be read.");
        return new GateSubmitOutcome(created, true, null, 201);
    }

    public async Task<GatePage> ListAsync(GateListQuery query, CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken);
        using var scope = scopeFactory.CreateScope();
        var entityQuery = scope.ServiceProvider.GetRequiredService<IEntityQuery>();
        var store = scope.ServiceProvider.GetRequiredService<IEntityStore>();

        var page = await entityQuery.Query(
            new EntityQuery(
                EntityType: GateEntityType,
                State: query.State,
                Status: null,
                Sort: EntitySort.CreatedUtc,
                Order: SortOrder.Desc,
                After: DecodeCursor(query.After),
                Limit: query.Limit,
                ParentId: query.ParentId),
            cancellationToken);

        var items = page.Items.Select(entity => Read(entity, store)).OfType<GateSubmissionRecord>().ToList();
        return new GatePage(items, page.Next is null || page.Items.Count == 0 ? null : EncodeCursor(page.Next));
    }

    public GateSubmissionRecord? Find(string gateItemId)
    {
        using var scope = scopeFactory.CreateScope();
        var store = scope.ServiceProvider.GetRequiredService<IEntityStore>();
        var entity = store.Load(gateItemId);
        return entity is null || !IsGateEntity(entity) ? null : Read(entity, store);
    }

    /// <summary>The payload the effect activity delivers for an item in <c>applying</c>, or null when it is not in that state.</summary>
    public GateEffectCallbackPayload? EffectPayloadFor(string gateItemId)
    {
        using var scope = scopeFactory.CreateScope();
        var store = scope.ServiceProvider.GetRequiredService<IEntityStore>();
        var entity = store.Load(gateItemId);
        if (entity is null || !IsGateEntity(entity) || !IsVersion2(entity) || entity.State != GateLifecycle.Applying)
        {
            return null;
        }

        var record = Read(entity, store);
        var decisionId = entity.Data["decision"]?["id"]?.GetValue<string>();
        return record is null || decisionId is null ? null : InMemoryGateStore.EffectPayload(record, decisionId);
    }

    public async Task<GateOutcome> ApplyAsync(string gateItemId, GateCommandRequest request, CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken);
        var (command, reason, actor) = (request.Command, request.Reason, request.Actor);

        EntityInstance? entity;
        using (var scope = scopeFactory.CreateScope())
        {
            entity = scope.ServiceProvider.GetRequiredService<IEntityStore>().Load(gateItemId);
        }

        if (entity is null || !IsGateEntity(entity))
        {
            return GateOutcome.Fail($"Submission '{gateItemId}' was not found.", 404);
        }

        if (!IsVersion2(entity))
        {
            return await ApplyLegacyAsync(entity, command, reason, actor, cancellationToken);
        }

        if (!GateLifecycle.AllowedFrom(command).Contains(entity.State))
        {
            return GateOutcome.Fail(
                $"Submission '{gateItemId}' is '{entity.State}', so it cannot be {GateLifecycle.AuditEvent(GateLifecycle.EventName(command))}.",
                409);
        }

        var currentRevision = entity.Data["revision"]?.GetValue<int>() ?? 1;
        if (request.ExpectedRevision is { } expected && expected != currentRevision)
        {
            return GateOutcome.Fail(GateItemIds.StaleRevisionMessage(gateItemId, currentRevision), 409);
        }

        var now = DateTimeOffset.UtcNow.ToString("O");
        var seqKey = entity.Seq.ToString(CultureInfo.InvariantCulture);
        var payload = new JsonObject
        {
            ["notes"] = new JsonObject
            {
                [seqKey] = new JsonObject { ["actorName"] = actor.Name, ["reason"] = reason, ["at"] = now },
            },
        };

        if (GateLifecycle.IsDecision(command))
        {
            payload["decision"] = new JsonObject
            {
                ["id"] = $"dec-{Guid.NewGuid():N}",
                ["kind"] = GateLifecycle.AuditEvent(GateLifecycle.EventName(command)),
                ["bySubject"] = actor.Subject,
                ["byName"] = actor.Name,
                ["at"] = now,
                ["reason"] = reason,
                ["revision"] = currentRevision,
            };
        }
        else if (command is GateCommand.Reopen or GateCommand.Revise)
        {
            payload["decision"] = null;
        }

        if (command == GateCommand.Revise && request.Revision is { } revision)
        {
            var number = currentRevision + 1;
            var current = entity.Data["proposal"].Deserialize<GateProposalRequest>(JsonOptions)
                ?? throw new InvalidOperationException($"Submission '{gateItemId}' could not be read.");
            payload["revision"] = number;
            payload["proposal"] = JsonSerializer.SerializeToNode(InMemoryGateStore.Revised(current, revision), JsonOptions);
            payload["revisions"] = new JsonObject
            {
                [number.ToString(CultureInfo.InvariantCulture)] = JsonSerializer.SerializeToNode(
                    new GateRevisionRecord(number, revision.DraftRef, revision.DraftHash, revision.Summary ?? current.Summary, revision.Evidence ?? current.Evidence, actor.Subject, actor.Name, now, revision.Note),
                    JsonOptions),
            };
            ((JsonObject)payload["notes"]![seqKey]!)["revision"] = number;
            ((JsonObject)payload["notes"]![seqKey]!)["draftRef"] = revision.DraftRef;
        }

        DispatchOutcome outcome;
        using (var scope = scopeFactory.CreateScope())
        {
            var dispatcher = scope.ServiceProvider.GetRequiredService<IStatechartDispatcher>();

            // Armed on the state the caller saw: if anything moved the item since, the engine drops the event.
            outcome = await dispatcher.Dispatch(
                gateItemId,
                new StateEvent(GateLifecycle.EventName(command), payload, By: actor.Subject, ArmedSeq: entity.Seq));
        }

        return outcome switch
        {
            DispatchOutcome.Transitioned => GateOutcome.Ok(Find(gateItemId)!),
            DispatchOutcome.DroppedStale => GateOutcome.Fail($"Submission '{gateItemId}' changed while this was being sent; reload it and try again.", 409),
            _ => GateOutcome.Fail($"Submission '{gateItemId}' could not move ({outcome}).", 409),
        };
    }

    public static bool IsGateEntity(EntityInstance entity) =>
        string.Equals(entity.EntityType, GateEntityType, StringComparison.Ordinal);

    private static bool IsVersion2(EntityInstance entity) =>
        entity.Data["lifecycle"] is JsonValue value && value.TryGetValue<int>(out var version) && version >= LifecycleVersion;

    private static GateSubmitOutcome Repeat(GateSubmissionRecord existing, GateProposalRequest proposal) =>
        GateItemIds.IsSameProposal(existing.Proposal, proposal)
            ? new GateSubmitOutcome(existing, false, null, 200)
            : new GateSubmitOutcome(null, false, GateItemIds.ConflictMessage, 409);

    private GateSubmissionRecord? Read(EntityInstance entity, IEntityStore store)
    {
        if (!IsVersion2(entity))
        {
            var legacy = entity.Data.Deserialize<GateSubmissionRecord>(JsonOptions);
            return legacy is null ? null : legacy with { Status = entity.State, LifecycleVersion = 1 };
        }

        var data = entity.Data;
        var proposal = data["proposal"].Deserialize<GateProposalRequest>(JsonOptions);
        if (proposal is null)
        {
            return null;
        }

        var submittedBySubject = Text(data["submittedBy"]?["subject"]) ?? "anonymous";
        var submittedByName = Text(data["submittedBy"]?["name"]) ?? submittedBySubject;
        var submittedAt = Text(data["submittedAt"]) ?? entity.CreatedUtc.ToString("O");
        var decision = data["decision"] as JsonObject;
        var effect = data["effect"] as JsonObject;
        var notes = data["notes"] as JsonObject;

        var audit = new List<GateAuditEntry>
        {
            new($"aud-{entity.Id}-submitted", entity.Id, "submitted", submittedBySubject, submittedByName, submittedAt, $"{proposal.Action} {proposal.resourceKey()} (draft {proposal.DraftRef})"),
        };

        foreach (var transition in store.Log(entity.Id).OrderBy(t => t.Seq))
        {
            var note = notes?[transition.Seq.ToString(CultureInfo.InvariantCulture)] as JsonObject;
            var auditEvent = GateLifecycle.AuditEvent(transition.Event);
            var system = transition.By is null;
            var detail = Text(note?["reason"]);
            if (transition.Event == "gate.revise")
            {
                var revisedTo = note?["revision"]?.GetValue<int>();
                detail = $"revision {revisedTo} (draft {Text(note?["draftRef"])})" + (detail is null ? string.Empty : $": {detail}");
            }
            else if (transition.Event == GateLifecycle.EffectAppliedEvent)
            {
                detail = Text(effect?["target"]);
            }
            else if (transition.Event == "activity.failed")
            {
                detail = effects.LastError(entity.Id) ?? "The change could not be applied.";
            }

            audit.Add(new GateAuditEntry(
                transition.Id.ToString(),
                entity.Id,
                auditEvent,
                transition.By ?? SystemActor,
                Text(note?["actorName"]) ?? (system ? "Gate" : transition.By!),
                transition.At.ToString("O"),
                detail));
        }

        var failed = entity.State == GateLifecycle.EffectFailed;
        return new GateSubmissionRecord(
            entity.Id,
            proposal,
            submittedBySubject,
            submittedByName,
            submittedAt,
            entity.State,
            Text(decision?["bySubject"]),
            Text(decision?["byName"]),
            Text(decision?["at"]),
            Text(decision?["reason"]),
            effect?["dispatched"]?.GetValue<bool>() ?? false,
            audit)
        {
            LifecycleVersion = LifecycleVersion,
            Revision = data["revision"]?.GetValue<int>() ?? 1,
            EffectTarget = Text(effect?["target"]),
            EffectAt = Text(effect?["at"]),
            EffectError = failed ? effects.LastError(entity.Id) ?? "The change could not be applied." : null,
            DecidedRevision = decision?["revision"]?.GetValue<int>(),
            Revisions = ReadRevisions(data["revisions"] as JsonObject),
        };
    }

    /// <summary>
    /// Items filed under version 1 of the statechart finish on it: approve or decline only, with the whole record in each
    /// event and the change delivered once, inline, as before.
    /// </summary>
    private async Task<GateOutcome> ApplyLegacyAsync(
        EntityInstance entity,
        GateCommand command,
        string? reason,
        GateActor actor,
        CancellationToken cancellationToken)
    {
        if (command is not (GateCommand.Approve or GateCommand.Decline) || entity.State != GateLifecycle.AwaitingApproval)
        {
            return GateOutcome.Fail($"Submission '{entity.Id}' was filed under the first version of the Gate and is '{entity.State}'; it can only be approved or declined while waiting.", 409);
        }

        var current = entity.Data.Deserialize<GateSubmissionRecord>(JsonOptions)
            ?? throw new InvalidOperationException($"Submission '{entity.Id}' could not be read.");
        var now = DateTimeOffset.UtcNow.ToString("O");
        var nextStatus = command == GateCommand.Approve ? GateLifecycle.LegacyApproved : GateLifecycle.Rejected;
        var decisionAudit = new GateAuditEntry($"aud-{Guid.NewGuid():N}", entity.Id, nextStatus, actor.Subject, actor.Name, now, reason);
        var updated = current with
        {
            Status = nextStatus,
            DecidedBySubject = actor.Subject,
            DecidedByName = actor.Name,
            DecidedAt = now,
            DecisionComment = reason,
            AuditTrail = [.. current.AuditTrail, decisionAudit],
        };

        using var scope = scopeFactory.CreateScope();
        var dispatcher = scope.ServiceProvider.GetRequiredService<IStatechartDispatcher>();
        var outcome = await dispatcher.Dispatch(
            entity.Id,
            new StateEvent(command == GateCommand.Approve ? "gate.approve" : "gate.decline", Serialize(updated), By: actor.Subject, ArmedSeq: entity.Seq));
        if (outcome is not DispatchOutcome.Transitioned)
        {
            return GateOutcome.Fail($"Submission '{entity.Id}' could not move ({outcome}).", 409);
        }

        if (command == GateCommand.Approve)
        {
            var result = await effects.ExecuteAsync(InMemoryGateStore.EffectPayload(updated, decisionAudit.AuditId), cancellationToken);
            if (!result.NoTarget)
            {
                var effectAudit = new GateAuditEntry($"aud-{Guid.NewGuid():N}", entity.Id, result.Dispatched ? "effect_executed" : "effect_failed", SystemActor, "Gate", DateTimeOffset.UtcNow.ToString("O"), result.Error ?? result.Target);
                updated = updated with { EffectDispatched = result.Dispatched, AuditTrail = [.. updated.AuditTrail, effectAudit] };
                await dispatcher.Dispatch(entity.Id, new StateEvent("gate.effect.recorded", Serialize(updated), By: SystemActor));
            }
        }

        return GateOutcome.Ok(updated with { LifecycleVersion = 1 });
    }

    private static IReadOnlyList<GateRevisionRecord> ReadRevisions(JsonObject? revisions) =>
        revisions is null
            ? []
            : revisions
                .Select(pair => pair.Value.Deserialize<GateRevisionRecord>(JsonOptions))
                .OfType<GateRevisionRecord>()
                .OrderBy(r => r.Revision)
                .ToList();

    private static JsonObject Serialize(GateSubmissionRecord record) =>
        JsonSerializer.SerializeToNode(record, JsonOptions) as JsonObject
        ?? throw new InvalidOperationException("Failed to serialize the Gate record.");

    private static string? Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static string EncodeCursor(EntityKey key) =>
        $"{key.CreatedUtc.Ticks.ToString(CultureInfo.InvariantCulture)}.{key.Id}";

    private static EntityKey? DecodeCursor(string? cursor)
    {
        if (string.IsNullOrWhiteSpace(cursor))
        {
            return null;
        }

        var dot = cursor.IndexOf('.');
        return dot > 0 && long.TryParse(cursor.AsSpan(0, dot), NumberStyles.None, CultureInfo.InvariantCulture, out var ticks)
            ? new EntityKey(new DateTime(ticks, DateTimeKind.Utc), cursor[(dot + 1)..])
            : null;
    }
}
