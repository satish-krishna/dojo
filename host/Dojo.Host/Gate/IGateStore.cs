using System.Collections.Concurrent;

namespace Dojo.Host.Gate;

/// <summary>
/// Persistence abstraction for <see cref="GateService"/>. Embedded Shokunin hosts use
/// <c>ShokuninGateStore</c> (durable statechart entities); remote-only hosts fall back to <see cref="InMemoryGateStore"/>.
/// </summary>
public interface IGateStore
{
    /// <summary>Atomically creates or returns an existing submission for the given idempotency key.</summary>
    Task<(GateSubmissionRecord Record, bool Created)> SubmitAsync(
        GateProposalRequest proposal,
        string actorSubject,
        string actorName,
        CancellationToken cancellationToken);

    IReadOnlyList<GateSubmissionRecord> List();

    GateSubmissionRecord? Find(string gateItemId);

    /// <summary>Records an approve/decline transition if the submission is currently <c>awaiting_approval</c>.</summary>
    Task<(GateSubmissionRecord? Record, GateAuditEntry? DecisionAudit, string? Error, int StatusCode)> RecordDecisionAsync(
        string gateItemId,
        string decision,
        string? comment,
        string approverSubject,
        string approverName,
        CancellationToken cancellationToken);

    /// <summary>Records the post-approval effect dispatch result and audit entry.</summary>
    Task<GateSubmissionRecord> RecordEffectAsync(
        string gateItemId,
        bool dispatched,
        string effectTarget,
        string gateTerm,
        CancellationToken cancellationToken);
}

/// <summary>
/// In-memory <see cref="IGateStore"/> used when Dojo runs without an embedded Shokunin persistence store.
/// </summary>
public sealed class InMemoryGateStore : IGateStore
{
    private readonly ConcurrentDictionary<string, GateSubmissionRecord> _byId = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, string> _byIdempotencyKey = new(StringComparer.Ordinal);
    private readonly object _decisionLock = new();
    private int _sequence;

    public Task<(GateSubmissionRecord Record, bool Created)> SubmitAsync(
        GateProposalRequest proposal,
        string actorSubject,
        string actorName,
        CancellationToken cancellationToken)
    {
        if (_byIdempotencyKey.TryGetValue(proposal.IdempotencyKey, out var existingId) &&
            _byId.TryGetValue(existingId, out var existing))
        {
            return Task.FromResult((existing, false));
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

        if (!_byIdempotencyKey.TryAdd(proposal.IdempotencyKey, id))
        {
            var winner = _byId[_byIdempotencyKey[proposal.IdempotencyKey]];
            return Task.FromResult((winner, false));
        }

        _byId[id] = record;
        return Task.FromResult((record, true));
    }

    public IReadOnlyList<GateSubmissionRecord> List() =>
        _byId.Values.OrderByDescending(r => r.SubmittedAt, StringComparer.Ordinal).ToList();

    public GateSubmissionRecord? Find(string gateItemId) =>
        _byId.TryGetValue(gateItemId, out var record) ? record : null;

    public Task<(GateSubmissionRecord? Record, GateAuditEntry? DecisionAudit, string? Error, int StatusCode)> RecordDecisionAsync(
        string gateItemId,
        string decision,
        string? comment,
        string approverSubject,
        string approverName,
        CancellationToken cancellationToken)
    {
        lock (_decisionLock)
        {
            if (!_byId.TryGetValue(gateItemId, out var current))
            {
                return Task.FromResult<(GateSubmissionRecord?, GateAuditEntry?, string?, int)>(
                    (null, null, $"Submission '{gateItemId}' was not found.", 404));
            }

            if (current.Status != "awaiting_approval")
            {
                return Task.FromResult<(GateSubmissionRecord?, GateAuditEntry?, string?, int)>(
                    (null, null, $"Submission '{gateItemId}' is already '{current.Status}'.", 409));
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

            current = current with
            {
                Status = nextStatus,
                DecidedBySubject = approverSubject,
                DecidedByName = approverName,
                DecidedAt = now,
                DecisionComment = comment,
                AuditTrail = [.. current.AuditTrail, decisionAudit],
            };
            _byId[gateItemId] = current;

            return Task.FromResult<(GateSubmissionRecord?, GateAuditEntry?, string?, int)>((current, decisionAudit, null, 200));
        }
    }

    public Task<GateSubmissionRecord> RecordEffectAsync(
        string gateItemId,
        bool dispatched,
        string effectTarget,
        string gateTerm,
        CancellationToken cancellationToken)
    {
        var effectAudit = new GateAuditEntry(
            $"aud-{Guid.NewGuid():N}",
            gateItemId,
            dispatched ? "effect_executed" : "effect_failed",
            "system:gate-dispatcher",
            gateTerm,
            DateTimeOffset.UtcNow.ToString("O"),
            effectTarget);

        lock (_decisionLock)
        {
            var updated = _byId[gateItemId] with
            {
                EffectDispatched = dispatched,
                AuditTrail = [.. _byId[gateItemId].AuditTrail, effectAudit],
            };
            _byId[gateItemId] = updated;
            return Task.FromResult(updated);
        }
    }
}
