using System.Text.Json;
using Dojo.Host.Brand;
using Dojo.Host.Events;

namespace Dojo.Host.Gate;

public sealed record GatePreview(string Format, JsonElement Content);

public sealed record GateProposalRequest(
    string ModuleId,
    string ResourceType,
    string ResourceId,
    string Action,
    string Title,
    string Summary,
    string DraftRef,
    string DraftHash,
    GatePreview Preview,
    IReadOnlyList<string>? ContextRefs,
    string? WorkflowId,
    string IdempotencyKey);

public sealed record GateSubmissionResponse(string GateItemId, string Status, string SubmittedAt);

/// <summary>A person's decision: <c>approve</c>, <c>decline</c> (send back), <c>reject</c> (stop) or <c>reopen</c>.</summary>
public sealed record GateDecisionRequest(string Decision, string? Comment);

/// <summary>A submitter taking its own proposal back before anyone decides it.</summary>
public sealed record GateWithdrawRequest(string? Reason);

public sealed record GateAuditEntry(
    string AuditId,
    string GateItemId,
    string Event,
    string ActorSubject,
    string ActorName,
    string Timestamp,
    string? Detail);

public sealed record GateSubmissionRecord(
    string GateItemId,
    GateProposalRequest Proposal,
    string SubmittedBySubject,
    string SubmittedByName,
    string SubmittedAt,
    string Status,
    string? DecidedBySubject,
    string? DecidedByName,
    string? DecidedAt,
    string? DecisionComment,
    bool EffectDispatched,
    IReadOnlyList<GateAuditEntry> AuditTrail)
{
    /// <summary>The Gate lifecycle version the item runs under; items keep the version they were submitted with.</summary>
    public int LifecycleVersion { get; init; } = 2;

    /// <summary>The revision of the proposal the item is on. Revisions arrive with evidence in a later version.</summary>
    public int Revision { get; init; } = 1;

    /// <summary>Where the approved change was delivered, or null when no module takes effects for it.</summary>
    public string? EffectTarget { get; init; }

    /// <summary>When the change was last delivered or last failed.</summary>
    public string? EffectAt { get; init; }

    /// <summary>Why the last attempt to deliver the change failed, while the item is <c>effect_failed</c>.</summary>
    public string? EffectError { get; init; }
}

/// <summary>What to list: an optional state, a page size and the cursor from the previous page.</summary>
public sealed record GateListQuery(string? State, int Limit, string? After)
{
    public const int DefaultLimit = 100;
    public const int MaxLimit = 500;

    public static GateListQuery Create(string? state, int? limit, string? after) =>
        new(string.IsNullOrWhiteSpace(state) ? null : state.Trim(), Math.Clamp(limit ?? DefaultLimit, 1, MaxLimit), string.IsNullOrWhiteSpace(after) ? null : after);
}

/// <summary>One page of Gate items, newest first, with the cursor for the next page when there is one.</summary>
public sealed record GatePage(IReadOnlyList<GateSubmissionRecord> Items, string? Next);

/// <summary>The actor sending a command: the subject, the display name, and whether the host knows it is the person.</summary>
public sealed record GateActor(string Subject, string Name, bool IsPerson);

/// <summary>The result of a store operation: the record, or an error with the HTTP status that explains it.</summary>
public sealed record GateOutcome(GateSubmissionRecord? Record, string? Error, int StatusCode)
{
    public static GateOutcome Ok(GateSubmissionRecord record) => new(record, null, 200);

    public static GateOutcome Fail(string error, int statusCode) => new(null, error, statusCode);
}

/// <summary>The result of a submission: the record and whether this call created it (false for a repeat).</summary>
public sealed record GateSubmitOutcome(GateSubmissionRecord? Record, bool Created, string? Error, int StatusCode);

public sealed record GateEffectCallbackPayload(
    string GateItemId,
    string AuditId,
    string ModuleId,
    string ResourceType,
    string ResourceId,
    string Action,
    string DraftRef,
    string DraftHash,
    string ApprovedBySubject,
    string ApprovedAt);

/// <summary>
/// The Gate behind <c>DOJO_GATED_SAVE</c>: idempotent submissions, the person-only decisions of the lifecycle
/// (<see cref="GateLifecycle"/>), withdrawal by the submitter, and the white-labelled <c>gate.*</c> events. Where the
/// approved change is delivered, and how often it is retried, belongs to the store and <see cref="GateEffectExecutor"/>.
/// </summary>
public sealed class GateService(
    EventRelayHub eventRelay,
    ValidatedDeployment deployment,
    GateEffectExecutor effects,
    IGateStore store)
{
    public void RegisterInProcessEffectHandler(
        string moduleId,
        Func<GateEffectCallbackPayload, CancellationToken, Task<bool>> handler) =>
        effects.RegisterInProcessHandler(moduleId, handler);

    public async Task<GateSubmitOutcome> SubmitAsync(
        GateProposalRequest proposal,
        string actorSubject,
        string actorName,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(proposal.IdempotencyKey))
        {
            return new GateSubmitOutcome(null, false, "An idempotency key is required, so a repeated submission is not filed twice.", 400);
        }

        var outcome = await store.SubmitAsync(proposal, actorSubject, actorName, cancellationToken);
        if (outcome is { Created: true, Record: { } record })
        {
            eventRelay.Publish(new ServerEventEnvelope(
                Type: "gate.submission.created",
                SourceModule: proposal.ModuleId,
                Payload: new
                {
                    gateItemId = record.GateItemId,
                    resourceType = proposal.ResourceType,
                    resourceId = proposal.ResourceId,
                    status = record.Status,
                },
                Notification: new ServerEventNotification(
                    Title: proposal.Title,
                    Detail: $"Waiting for {deployment.ApproverTerm} in {deployment.GateTerm} ({record.GateItemId}).",
                    Severity: "waiting",
                    ActionIntent: new ServerNavIntent("gate-item", Id: record.GateItemId))));
        }

        return outcome;
    }

    public Task<GatePage> ListAsync(GateListQuery query, CancellationToken cancellationToken) =>
        store.ListAsync(query, cancellationToken);

    public GateSubmissionRecord? Find(string gateItemId) => store.Find(gateItemId);

    public Task<GateOutcome> DecideAsync(
        string gateItemId,
        GateDecisionRequest request,
        GateActor actor,
        CancellationToken cancellationToken)
    {
        if (!GateLifecycle.TryParseDecision(request.Decision, out var command))
        {
            return Task.FromResult(GateOutcome.Fail("Decision must be 'approve', 'decline', 'reject' or 'reopen'.", 400));
        }

        return SendAsync(gateItemId, command, request.Comment, actor, cancellationToken);
    }

    public Task<GateOutcome> WithdrawAsync(string gateItemId, string? reason, GateActor actor, CancellationToken cancellationToken) =>
        SendAsync(gateItemId, GateCommand.Withdraw, reason, actor, cancellationToken);

    public Task<GateOutcome> RetryEffectAsync(string gateItemId, GateActor actor, CancellationToken cancellationToken) =>
        SendAsync(gateItemId, GateCommand.RetryEffect, null, actor, cancellationToken);

    /// <summary>Publishes the outcome of a change delivered after the decision (the durable store applies it in the background).</summary>
    public void PublishEffectOutcome(GateSubmissionRecord record)
    {
        var applied = record.Status == GateLifecycle.Applied;
        eventRelay.Publish(new ServerEventEnvelope(
            Type: applied ? "gate.effect.applied" : "gate.effect.failed",
            SourceModule: "gate",
            Payload: new
            {
                gateItemId = record.GateItemId,
                status = record.Status,
                effectDispatched = record.EffectDispatched,
            },
            Notification: new ServerEventNotification(
                Title: record.Proposal.Title,
                Detail: applied
                    ? $"The approved change was applied ({deployment.GateTerm})."
                    : $"The approved change could not be applied; retry it in {deployment.GateTerm}.",
                Severity: applied ? "success" : "error",
                ActionIntent: new ServerNavIntent("gate-item", Id: record.GateItemId))));
    }

    private async Task<GateOutcome> SendAsync(
        string gateItemId,
        GateCommand command,
        string? reason,
        GateActor actor,
        CancellationToken cancellationToken)
    {
        if (GateLifecycle.PersonOnly(command) && !actor.IsPerson)
        {
            return GateOutcome.Fail("Decisions belong to the person; automated or model-originated decisions are refused.", 403);
        }

        if (GateLifecycle.RequiresReason(command) && string.IsNullOrWhiteSpace(reason))
        {
            return GateOutcome.Fail(command == GateCommand.Reopen
                ? "A reason is required to reopen, so the record says why it was looked at again."
                : "A reason is required to decline, so the sender learns why.", 400);
        }

        if (command == GateCommand.Withdraw && !actor.IsPerson)
        {
            var current = store.Find(gateItemId);
            if (current is not null && !string.Equals(current.SubmittedBySubject, actor.Subject, StringComparison.Ordinal))
            {
                return GateOutcome.Fail("Only whoever submitted a proposal, or the person, may withdraw it.", 403);
            }
        }

        var outcome = await store.ApplyAsync(gateItemId, command, string.IsNullOrWhiteSpace(reason) ? null : reason.Trim(), actor, cancellationToken);
        if (outcome.Record is not { } record)
        {
            return outcome;
        }

        eventRelay.Publish(new ServerEventEnvelope(
            Type: "gate.decision.recorded",
            SourceModule: "gate",
            Payload: new
            {
                gateItemId,
                status = record.Status,
                decision = GateLifecycle.AuditEvent(GateLifecycle.EventName(command)),
                approved = command == GateCommand.Approve,
                decidedBy = actor.Name,
                effectDispatched = record.EffectDispatched,
            },
            Notification: new ServerEventNotification(
                Title: record.Proposal.Title,
                Detail: $"{actor.Name} {Verb(command)} in {deployment.GateTerm}.",
                Severity: command is GateCommand.Approve or GateCommand.RetryEffect ? "success" : command == GateCommand.Reopen ? "waiting" : "error",
                ActionIntent: new ServerNavIntent("gate-item", Id: gateItemId))));

        if (record.Status is GateLifecycle.Applied or GateLifecycle.EffectFailed)
        {
            // The in-memory store delivers the change inline, so its outcome is already known.
            PublishEffectOutcome(record);
        }

        return outcome;
    }

    private static string Verb(GateCommand command) => command switch
    {
        GateCommand.Approve => "approved",
        GateCommand.Decline => "sent it back",
        GateCommand.Reject => "rejected",
        GateCommand.Reopen => "reopened",
        GateCommand.Withdraw => "withdrew it",
        GateCommand.RetryEffect => "retried the change",
        _ => "acted",
    };

    public static string ComputeSignature(string secret, string body) => GateEffectExecutor.ComputeSignature(secret, body);
}

internal static class GateProposalExtensions
{
    public static string resourceKey(this GateProposalRequest proposal) =>
        $"{proposal.ResourceType}:{proposal.ResourceId}";
}
