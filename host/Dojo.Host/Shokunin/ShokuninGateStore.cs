using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using Dojo.Host.Gate;
using Microsoft.Extensions.DependencyInjection;
using Shokunin.Modules.Definitions.Domain;
using Shokunin.Statecharts.Durable;
using Shokunin.Statecharts.Runtime;

namespace Dojo.Host.Shokunin;

/// <summary>
/// Durable <see cref="IGateStore"/> backed by Shokunin's statechart runtime.
/// Each Gate submission is persisted as a durable <c>dojo-gate-submission</c> entity pinned to the
/// platform statechart definition, giving every proposal durable storage across restarts and an atomic
/// Shokunin transition log alongside Dojo's Gate audit trail.
/// </summary>
public sealed class ShokuninGateStore(IServiceScopeFactory scopeFactory) : IGateStore
{
    public const string GateDefinitionId = "dojo-gate-submission";
    public const string GateEntityType = "dojo-gate-submission";

    private const string GateStatechartJson = """
        {
          "entityType": "dojo-gate-submission",
          "version": 1,
          "metadata": {
            "displayName": "Gate Submission",
            "description": "Platform statechart governing gated proposals from submission through human approval or decline.",
            "category": "Platform",
            "tags": ["platform", "gate"]
          },
          "initial": "awaiting_approval",
          "states": {
            "awaiting_approval": {
              "on": {
                "gate.approve": [{ "to": "approved" }],
                "gate.decline": [{ "to": "rejected" }]
              }
            },
            "approved": {
              "on": {
                "gate.effect.recorded": [{ "to": "approved" }]
              }
            },
            "rejected": {
              "terminal": true
            }
          }
        }
        """;

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly ConcurrentDictionary<string, string> _byIdempotencyKey = new(StringComparer.Ordinal);
    private readonly SemaphoreSlim _initLock = new(1, 1);
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private volatile bool _initialized;
    private int _definitionVersion = 1;
    private int _sequence;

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
            var published = await publisher.Publish(
                new DefinitionDraft(GateDefinitionId, DefinitionKind.Statechart, GateStatechartJson, "system:dojo-host"),
                cancellationToken);

            if (!published.IsSuccess || published.Value is null)
            {
                throw new InvalidOperationException(
                    $"Failed to register platform statechart '{GateDefinitionId}': {published.Error?.Message}");
            }

            _definitionVersion = published.Value.Record.Version;

            // Hydrate idempotency index and sequence counter from existing durable gate entities.
            var query = scope.ServiceProvider.GetRequiredService<IEntityQuery>();
            EntityKey? cursor = null;
            var maxSeq = 0;

            while (true)
            {
                var page = await query.Query(
                    new EntityQuery(
                        EntityType: GateEntityType,
                        State: null,
                        Status: null,
                        Sort: EntitySort.CreatedUtc,
                        Order: SortOrder.Asc,
                        After: cursor,
                        Limit: 100),
                    cancellationToken);

                foreach (var entity in page.Items)
                {
                    var record = DeserializeRecord(entity);
                    if (record is not null)
                    {
                        _byIdempotencyKey[record.Proposal.IdempotencyKey] = record.GateItemId;
                    }

                    if (entity.Id.StartsWith("gate-", StringComparison.Ordinal) &&
                        int.TryParse(entity.Id.AsSpan("gate-".Length), out var num) &&
                        num > maxSeq)
                    {
                        maxSeq = num;
                    }
                }

                if (page.Next is null || page.Items.Count == 0)
                {
                    break;
                }

                cursor = page.Next;
            }

            _sequence = maxSeq;
            _initialized = true;
        }
        finally
        {
            _initLock.Release();
        }
    }

    public async Task<(GateSubmissionRecord Record, bool Created)> SubmitAsync(
        GateProposalRequest proposal,
        string actorSubject,
        string actorName,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken);

        await _writeLock.WaitAsync(cancellationToken);
        try
        {
            if (_byIdempotencyKey.TryGetValue(proposal.IdempotencyKey, out var existingId))
            {
                var existing = Find(existingId);
                if (existing is not null)
                {
                    return (existing, false);
                }
            }

            var id = $"gate-{Interlocked.Increment(ref _sequence)}";
            var now = DateTimeOffset.UtcNow.ToString("O");
            var audit = new GateAuditEntry(
                $"aud-{Guid.NewGuid():N}",
                id,
                "submitted",
                actorSubject,
                actorName,
                now,
                $"{proposal.Action} {proposal.resourceKey()} (draft {proposal.DraftRef})");

            var record = new GateSubmissionRecord(
                id,
                proposal,
                actorSubject,
                actorName,
                now,
                "awaiting_approval",
                null,
                null,
                null,
                null,
                false,
                [audit]);

            var data = SerializeData(record);
            using var scope = scopeFactory.CreateScope();
            var dispatcher = scope.ServiceProvider.GetRequiredService<IStatechartDispatcher>();
            await dispatcher.Create(id, GateDefinitionId, _definitionVersion, data);

            _byIdempotencyKey[proposal.IdempotencyKey] = id;
            return (record, true);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public IReadOnlyList<GateSubmissionRecord> List()
    {
        EnsureInitializedSync();
        using var scope = scopeFactory.CreateScope();
        var query = scope.ServiceProvider.GetRequiredService<IEntityQuery>();
        var items = new List<GateSubmissionRecord>();
        EntityKey? cursor = null;

        while (true)
        {
            var page = query.Query(
                new EntityQuery(
                    EntityType: GateEntityType,
                    State: null,
                    Status: null,
                    Sort: EntitySort.CreatedUtc,
                    Order: SortOrder.Desc,
                    After: cursor,
                    Limit: 100),
                CancellationToken.None).GetAwaiter().GetResult();

            foreach (var entity in page.Items)
            {
                var record = DeserializeRecord(entity);
                if (record is not null)
                {
                    items.Add(record);
                }
            }

            if (page.Next is null || page.Items.Count == 0)
            {
                break;
            }

            cursor = page.Next;
        }

        return items.OrderByDescending(r => r.SubmittedAt, StringComparer.Ordinal).ToList();
    }

    public GateSubmissionRecord? Find(string gateItemId)
    {
        EnsureInitializedSync();
        using var scope = scopeFactory.CreateScope();
        var store = scope.ServiceProvider.GetRequiredService<IEntityStore>();
        var entity = store.Load(gateItemId);
        return entity is null || !string.Equals(entity.EntityType, GateEntityType, StringComparison.Ordinal)
            ? null
            : DeserializeRecord(entity);
    }

    public async Task<(GateSubmissionRecord? Record, GateAuditEntry? DecisionAudit, string? Error, int StatusCode)> RecordDecisionAsync(
        string gateItemId,
        string decision,
        string? comment,
        string approverSubject,
        string approverName,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken);

        await _writeLock.WaitAsync(cancellationToken);
        try
        {
            var current = Find(gateItemId);
            if (current is null)
            {
                return (null, null, $"Submission '{gateItemId}' was not found.", 404);
            }

            if (current.Status != "awaiting_approval")
            {
                return (null, null, $"Submission '{gateItemId}' is already '{current.Status}'.", 409);
            }

            var now = DateTimeOffset.UtcNow.ToString("O");
            var nextStatus = decision == "approve" ? "approved" : "rejected";
            var decisionAudit = new GateAuditEntry(
                $"aud-{Guid.NewGuid():N}",
                gateItemId,
                nextStatus,
                approverSubject,
                approverName,
                now,
                comment);

            var updated = current with
            {
                Status = nextStatus,
                DecidedBySubject = approverSubject,
                DecidedByName = approverName,
                DecidedAt = now,
                DecisionComment = comment,
                AuditTrail = [.. current.AuditTrail, decisionAudit],
            };

            var evtName = decision == "approve" ? "gate.approve" : "gate.decline";
            using var scope = scopeFactory.CreateScope();
            var dispatcher = scope.ServiceProvider.GetRequiredService<IStatechartDispatcher>();
            var outcome = await dispatcher.Dispatch(
                gateItemId,
                new StateEvent(evtName, SerializeData(updated), By: approverSubject));

            if (outcome is not DispatchOutcome.Transitioned)
            {
                return (null, null, $"Submission '{gateItemId}' could not transition ({outcome}).", 409);
            }

            return (updated, decisionAudit, null, 200);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public async Task<GateSubmissionRecord> RecordEffectAsync(
        string gateItemId,
        bool dispatched,
        string effectTarget,
        string gateTerm,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken);

        await _writeLock.WaitAsync(cancellationToken);
        try
        {
            var current = Find(gateItemId)
                ?? throw new InvalidOperationException($"Submission '{gateItemId}' was not found.");

            var effectAudit = new GateAuditEntry(
                $"aud-{Guid.NewGuid():N}",
                gateItemId,
                dispatched ? "effect_executed" : "effect_failed",
                "system:gate-dispatcher",
                gateTerm,
                DateTimeOffset.UtcNow.ToString("O"),
                effectTarget);

            var updated = current with
            {
                EffectDispatched = dispatched,
                AuditTrail = [.. current.AuditTrail, effectAudit],
            };

            using var scope = scopeFactory.CreateScope();
            var dispatcher = scope.ServiceProvider.GetRequiredService<IStatechartDispatcher>();
            await dispatcher.Dispatch(
                gateItemId,
                new StateEvent("gate.effect.recorded", SerializeData(updated), By: "system:gate-dispatcher"));

            return updated;
        }
        finally
        {
            _writeLock.Release();
        }
    }

    private void EnsureInitializedSync()
    {
        if (!_initialized)
        {
            InitializeAsync(CancellationToken.None).GetAwaiter().GetResult();
        }
    }

    private static JsonObject SerializeData(GateSubmissionRecord record)
    {
        var node = JsonSerializer.SerializeToNode(record, JsonOptions) as JsonObject
            ?? throw new InvalidOperationException("Failed to serialize GateSubmissionRecord to JsonObject.");
        return node;
    }

    private static GateSubmissionRecord? DeserializeRecord(EntityInstance entity)
    {
        var record = entity.Data.Deserialize<GateSubmissionRecord>(JsonOptions);
        if (record is null)
        {
            return null;
        }

        // Authoritative state comes from the Shokunin entity state.
        return record with { Status = entity.State };
    }
}
