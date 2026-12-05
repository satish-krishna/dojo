using System.Text.Json;
using Dojo.Host.Brand;
using Dojo.Host.Events;

namespace Dojo.Host.Gate;

public sealed record GatePreview(string Format, JsonElement Content);

/// <summary>
/// One piece of evidence behind a proposal: a test run, a review, a diff, a run transcript, a document, a pull request.
/// The Gate keeps the reference and its hash, never the artifact. <c>Kind</c> is an open lowercase slug.
/// </summary>
public sealed record GateEvidence(string Kind, string Label, string? Uri, string? Hash, string? Summary);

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
    string IdempotencyKey)
{
    /// <summary>What backs the proposal, checked against the Gate policy before the person may approve it.</summary>
    public IReadOnlyList<GateEvidence>? Evidence { get; init; }

    /// <summary>
    /// The engine entity this proposal belongs to, if any. The Gate item is then that entity's child, so the entity's
    /// statechart can wait for it (for example on <c>children.byType."dojo-gate-submission".byState.applied</c>).
    /// </summary>
    public string? ParentId { get; init; }
}

public sealed record GateSubmissionResponse(string GateItemId, string Status, string SubmittedAt);

/// <summary>
/// A person's decision: <c>approve</c>, <c>decline</c> (send back), <c>reject</c> (stop) or <c>reopen</c>. <c>Revision</c>
/// names the revision the person looked at; when it is not the item's current revision the decision is refused.
/// </summary>
public sealed record GateDecisionRequest(string Decision, string? Comment)
{
    public int? Revision { get; init; }
}

/// <summary>A new revision of a proposal that was sent back: the new draft, and optionally its summary, preview and evidence.</summary>
public sealed record GateRevisionRequest(
    string DraftRef,
    string DraftHash,
    string? Summary,
    GatePreview? Preview,
    IReadOnlyList<GateEvidence>? Evidence,
    string? Note);

/// <summary>One revision of a proposal, as it was submitted.</summary>
public sealed record GateRevisionRecord(
    int Revision,
    string DraftRef,
    string DraftHash,
    string? Summary,
    IReadOnlyList<GateEvidence>? Evidence,
    string BySubject,
    string ByName,
    string At,
    string? Note);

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

    /// <summary>The revision the latest decision was made on, if there is one.</summary>
    public int? DecidedRevision { get; init; }

    /// <summary>Every revision of the proposal, oldest first. Version 1 items have none.</summary>
    public IReadOnlyList<GateRevisionRecord> Revisions { get; init; } = [];

    /// <summary>The evidence kinds the Gate policy asks for before this proposal may be approved.</summary>
    public IReadOnlyList<string> RequiredEvidence { get; init; } = [];

    /// <summary>The required evidence kinds the current revision does not carry yet. Approve is refused while any are missing.</summary>
    public IReadOnlyList<string> MissingEvidence { get; init; } = [];
}

/// <summary>What to list: an optional state and parent entity, a page size and the cursor from the previous page.</summary>
public sealed record GateListQuery(string? State, int Limit, string? After, string? ParentId = null)
{
    public const int DefaultLimit = 100;
    public const int MaxLimit = 500;

    public static GateListQuery Create(string? state, int? limit, string? after, string? parentId = null) =>
        new(
            string.IsNullOrWhiteSpace(state) ? null : state.Trim(),
            Math.Clamp(limit ?? DefaultLimit, 1, MaxLimit),
            string.IsNullOrWhiteSpace(after) ? null : after,
            string.IsNullOrWhiteSpace(parentId) ? null : parentId.Trim());
}

/// <summary>One page of Gate items, newest first, with the cursor for the next page when there is one.</summary>
public sealed record GatePage(IReadOnlyList<GateSubmissionRecord> Items, string? Next);

/// <summary>The actor sending a command: the subject, the display name, and whether the host knows it is the person.</summary>
public sealed record GateActor(string Subject, string Name, bool IsPerson);

/// <summary>
/// One lifecycle command for a store: who sends it, the reason, the revision the sender saw (refused when stale), and
/// the new revision when the command is <see cref="GateCommand.Revise"/>.
/// </summary>
public sealed record GateCommandRequest(
    GateCommand Command,
    string? Reason,
    GateActor Actor,
    int? ExpectedRevision = null,
    GateRevisionRequest? Revision = null);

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
    string ApprovedAt)
{
    /// <summary>The revision the person approved; the draft reference and hash above are that revision's.</summary>
    public int Revision { get; init; } = 1;
}

/// <summary>
/// The Gate behind <c>DOJO_GATED_SAVE</c>: idempotent submissions with evidence, the person-only decisions of the
/// lifecycle (<see cref="GateLifecycle"/>) bound to the revision the person saw, revisions and withdrawal by the
/// submitter, the evidence policy (<see cref="GatePolicy"/>), and the white-labelled <c>gate.*</c> events. Where the
/// approved change is delivered, and how often it is retried, belongs to the store and <see cref="GateEffectExecutor"/>.
/// </summary>
public sealed class GateService(
    EventRelayHub eventRelay,
    ValidatedDeployment deployment,
    GateEffectExecutor effects,
    GatePolicy policy,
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

        if (GatePolicy.ValidateEvidence(proposal.Evidence) is { } evidenceError)
        {
            return new GateSubmitOutcome(null, false, evidenceError, 400);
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

        return outcome with { Record = Annotate(outcome.Record) };
    }

    public async Task<GatePage> ListAsync(GateListQuery query, CancellationToken cancellationToken)
    {
        var page = await store.ListAsync(query, cancellationToken);
        return page with { Items = page.Items.Select(r => Annotate(r)!).ToList() };
    }

    public GateSubmissionRecord? Find(string gateItemId) => Annotate(store.Find(gateItemId));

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

        return SendAsync(gateItemId, command, request.Comment, actor, cancellationToken, request.Revision);
    }

    public Task<GateOutcome> WithdrawAsync(string gateItemId, string? reason, GateActor actor, CancellationToken cancellationToken) =>
        SendAsync(gateItemId, GateCommand.Withdraw, reason, actor, cancellationToken);

    public Task<GateOutcome> RetryEffectAsync(string gateItemId, GateActor actor, CancellationToken cancellationToken) =>
        SendAsync(gateItemId, GateCommand.RetryEffect, null, actor, cancellationToken);

    /// <summary>Files a new revision of a proposal that was sent back, which puts it in front of the person again.</summary>
    public Task<GateOutcome> ReviseAsync(string gateItemId, GateRevisionRequest revision, GateActor actor, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(revision.DraftRef) || string.IsNullOrWhiteSpace(revision.DraftHash))
        {
            return Task.FromResult(GateOutcome.Fail("A revision needs the new draft's reference and hash.", 400));
        }

        if (GatePolicy.ValidateEvidence(revision.Evidence) is { } evidenceError)
        {
            return Task.FromResult(GateOutcome.Fail(evidenceError, 400));
        }

        return SendAsync(gateItemId, GateCommand.Revise, revision.Note, actor, cancellationToken, revision: revision);
    }

    /// <summary>Adds what the evidence policy asks of a record and what its current revision is still missing.</summary>
    private GateSubmissionRecord? Annotate(GateSubmissionRecord? record) =>
        record is null
            ? null
            : record with { RequiredEvidence = policy.Required(record.Proposal), MissingEvidence = policy.Missing(record.Proposal) };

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
        CancellationToken cancellationToken,
        int? expectedRevision = null,
        GateRevisionRequest? revision = null)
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

        var current = store.Find(gateItemId);
        if (command is GateCommand.Withdraw or GateCommand.Revise && !actor.IsPerson &&
            current is not null && !string.Equals(current.SubmittedBySubject, actor.Subject, StringComparison.Ordinal))
        {
            return GateOutcome.Fail("Only whoever submitted a proposal, or the person, may withdraw or revise it.", 403);
        }

        if (command == GateCommand.Approve && current is not null)
        {
            var missing = policy.Missing(current.Proposal);
            if (missing.Count > 0)
            {
                return GateOutcome.Fail($"This proposal needs evidence before it can be approved: {string.Join(", ", missing)}.", 409);
            }

            // The policy was checked on this revision, so the store must refuse the approval if another revision lands first.
            expectedRevision ??= current.Revision;
        }

        var outcome = await store.ApplyAsync(
            gateItemId,
            new GateCommandRequest(command, string.IsNullOrWhiteSpace(reason) ? null : reason.Trim(), actor, expectedRevision, revision),
            cancellationToken);
        if (Annotate(outcome.Record) is not { } record)
        {
            return outcome;
        }

        outcome = outcome with { Record = record };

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
                Severity: command is GateCommand.Approve or GateCommand.RetryEffect ? "success" : command is GateCommand.Reopen or GateCommand.Revise ? "waiting" : "error",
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
        GateCommand.Revise => "sent a new revision",
        _ => "acted",
    };

    public static string ComputeSignature(string secret, string body) => GateEffectExecutor.ComputeSignature(secret, body);
}

internal static class GateProposalExtensions
{
    public static string resourceKey(this GateProposalRequest proposal) =>
        $"{proposal.ResourceType}:{proposal.ResourceId}";
}
