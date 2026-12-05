using System.Security.Cryptography;
using System.Text;

namespace Dojo.Host.Gate;

/// <summary>
/// Persistence for <see cref="GateService"/>. Embedded engine hosts use <c>ShokuninGateStore</c> (durable statechart
/// entities, the change delivered by the <c>applying</c> state's activity); a host without the embedded engine uses
/// <see cref="InMemoryGateStore"/> only when <c>Host:Gate:AllowInMemoryStore</c> says so.
/// </summary>
public interface IGateStore
{
    /// <summary>
    /// Files a proposal, or returns the one already filed under its idempotency key. The key decides the item's id, so the
    /// store itself refuses a second item for it. Reusing a key for a different draft is a conflict.
    /// </summary>
    Task<GateSubmitOutcome> SubmitAsync(
        GateProposalRequest proposal,
        string actorSubject,
        string actorName,
        CancellationToken cancellationToken);

    Task<GatePage> ListAsync(GateListQuery query, CancellationToken cancellationToken);

    GateSubmissionRecord? Find(string gateItemId);

    /// <summary>Sends a lifecycle command. The caller has already checked who may send it and whether it needs a reason.</summary>
    Task<GateOutcome> ApplyAsync(
        string gateItemId,
        GateCommand command,
        string? reason,
        GateActor actor,
        CancellationToken cancellationToken);
}

/// <summary>How a Gate item's id is derived: from its idempotency key, so a repeat names the same item.</summary>
public static class GateItemIds
{
    public const string Prefix = "gate-";

    public static string FromIdempotencyKey(string idempotencyKey)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(idempotencyKey));
        return Prefix + Convert.ToHexStringLower(hash)[..24];
    }

    public static string ConflictMessage =>
        "This idempotency key was already used for a different draft; use a new key for a new proposal.";
}

/// <summary>
/// The Gate's records held in memory, for a host without the embedded engine when explicitly allowed. It follows the same
/// lifecycle as the durable store and delivers an approved change inline, once per approve or retry. Everything is lost
/// when the host stops.
/// </summary>
public sealed class InMemoryGateStore(GateEffectExecutor effects) : IGateStore
{
    private readonly Dictionary<string, Entry> _byId = new(StringComparer.Ordinal);
    private readonly SemaphoreSlim _lock = new(1, 1);

    private sealed class Entry
    {
        public required GateSubmissionRecord Record { get; set; }

        public required long Order { get; init; }

        public string? DecisionId { get; set; }
    }

    private long _order;

    public async Task<GateSubmitOutcome> SubmitAsync(
        GateProposalRequest proposal,
        string actorSubject,
        string actorName,
        CancellationToken cancellationToken)
    {
        var id = GateItemIds.FromIdempotencyKey(proposal.IdempotencyKey);
        await _lock.WaitAsync(cancellationToken);
        try
        {
            if (_byId.TryGetValue(id, out var existing))
            {
                return existing.Record.Proposal.DraftHash == proposal.DraftHash
                    ? new GateSubmitOutcome(existing.Record, false, null, 200)
                    : new GateSubmitOutcome(null, false, GateItemIds.ConflictMessage, 409);
            }

            var now = DateTimeOffset.UtcNow.ToString("O");
            var record = new GateSubmissionRecord(
                id,
                proposal,
                actorSubject,
                actorName,
                now,
                GateLifecycle.AwaitingApproval,
                null,
                null,
                null,
                null,
                false,
                [new GateAuditEntry($"aud-{Guid.NewGuid():N}", id, "submitted", actorSubject, actorName, now, $"{proposal.Action} {proposal.resourceKey()} (draft {proposal.DraftRef})")]);

            _byId[id] = new Entry { Record = record, Order = ++_order };
            return new GateSubmitOutcome(record, true, null, 201);
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task<GatePage> ListAsync(GateListQuery query, CancellationToken cancellationToken)
    {
        await _lock.WaitAsync(cancellationToken);
        try
        {
            var after = long.TryParse(query.After, out var cursor) ? cursor : long.MaxValue;
            var matching = _byId.Values
                .Where(e => e.Order < after && (query.State is null || e.Record.Status == query.State))
                .OrderByDescending(e => e.Order)
                .Take(query.Limit + 1)
                .ToList();
            var page = matching.Take(query.Limit).ToList();
            var next = matching.Count > query.Limit ? page[^1].Order.ToString() : null;
            return new GatePage(page.Select(e => e.Record).ToList(), next);
        }
        finally
        {
            _lock.Release();
        }
    }

    public GateSubmissionRecord? Find(string gateItemId)
    {
        _lock.Wait();
        try
        {
            return _byId.TryGetValue(gateItemId, out var entry) ? entry.Record : null;
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task<GateOutcome> ApplyAsync(
        string gateItemId,
        GateCommand command,
        string? reason,
        GateActor actor,
        CancellationToken cancellationToken)
    {
        await _lock.WaitAsync(cancellationToken);
        try
        {
            if (!_byId.TryGetValue(gateItemId, out var entry))
            {
                return GateOutcome.Fail($"Submission '{gateItemId}' was not found.", 404);
            }

            var current = entry.Record;
            if (!GateLifecycle.AllowedFrom(command).Contains(current.Status))
            {
                return GateOutcome.Fail($"Submission '{gateItemId}' is '{current.Status}', so it cannot be {GateLifecycle.AuditEvent(GateLifecycle.EventName(command))}.", 409);
            }

            var now = DateTimeOffset.UtcNow.ToString("O");
            var audit = new GateAuditEntry($"aud-{Guid.NewGuid():N}", gateItemId, GateLifecycle.AuditEvent(GateLifecycle.EventName(command)), actor.Subject, actor.Name, now, reason);
            var next = current with
            {
                Status = GateLifecycle.Target(command),
                AuditTrail = [.. current.AuditTrail, audit],
            };

            if (GateLifecycle.IsDecision(command))
            {
                entry.DecisionId = audit.AuditId;
                next = next with { DecidedBySubject = actor.Subject, DecidedByName = actor.Name, DecidedAt = now, DecisionComment = reason };
            }
            else if (command == GateCommand.Reopen)
            {
                entry.DecisionId = null;
                next = next with { DecidedBySubject = null, DecidedByName = null, DecidedAt = null, DecisionComment = null };
            }

            if (next.Status == GateLifecycle.Applying)
            {
                var result = await effects.ExecuteAsync(EffectPayload(next, entry.DecisionId ?? audit.AuditId), cancellationToken);
                var succeeded = result.Dispatched || result.NoTarget;
                var effectAudit = new GateAuditEntry(
                    $"aud-{Guid.NewGuid():N}",
                    gateItemId,
                    succeeded ? "effect_executed" : "effect_failed",
                    "system:gate-dispatcher",
                    "Gate",
                    DateTimeOffset.UtcNow.ToString("O"),
                    result.Error ?? result.Target);
                next = next with
                {
                    Status = succeeded ? GateLifecycle.Applied : GateLifecycle.EffectFailed,
                    EffectDispatched = result.Dispatched,
                    EffectTarget = result.Target,
                    EffectAt = effectAudit.Timestamp,
                    EffectError = result.Error,
                    AuditTrail = result.NoTarget ? next.AuditTrail : [.. next.AuditTrail, effectAudit],
                };
            }

            entry.Record = next;
            return GateOutcome.Ok(next);
        }
        finally
        {
            _lock.Release();
        }
    }

    /// <summary>The payload an approved item's module receives, signed when it goes over HTTP.</summary>
    public static GateEffectCallbackPayload EffectPayload(GateSubmissionRecord record, string decisionId) => new(
        record.GateItemId,
        decisionId,
        record.Proposal.ModuleId,
        record.Proposal.ResourceType,
        record.Proposal.ResourceId,
        record.Proposal.Action,
        record.Proposal.DraftRef,
        record.Proposal.DraftHash,
        record.DecidedBySubject ?? "user:local",
        record.DecidedAt ?? DateTimeOffset.UtcNow.ToString("O"));
}
