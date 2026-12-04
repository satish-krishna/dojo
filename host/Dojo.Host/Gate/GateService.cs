using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dojo.Host.Brand;
using Dojo.Host.Events;
using Dojo.Host.Options;
using Microsoft.Extensions.Options;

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

public sealed record GateDecisionRequest(string Decision, string? Comment);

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
    IReadOnlyList<GateAuditEntry> AuditTrail);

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
/// MVP Gate & Audit service backing `DOJO_GATED_SAVE`: idempotent draft submissions, immutable audit trail,
/// human-only approval enforcement, HMAC-SHA256 signed post-approval effect dispatch, and EventRelayHub broadcasts.
/// </summary>
public sealed class GateService(
    EventRelayHub eventRelay,
    ValidatedDeployment deployment,
    IOptions<DojoHostOptions> hostOptions,
    IHttpClientFactory httpClientFactory)
{
    private readonly ConcurrentDictionary<string, GateSubmissionRecord> _byId = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, string> _byIdempotencyKey = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, Func<GateEffectCallbackPayload, CancellationToken, Task<bool>>> _inProcessHandlers = new(StringComparer.Ordinal);
    private readonly object _decisionLock = new();
    private int _sequence;

    public void RegisterInProcessEffectHandler(
        string moduleId,
        Func<GateEffectCallbackPayload, CancellationToken, Task<bool>> handler)
    {
        _inProcessHandlers[moduleId] = handler;
    }

    public GateSubmissionResponse Submit(GateProposalRequest proposal, string actorSubject, string actorName)
    {
        if (_byIdempotencyKey.TryGetValue(proposal.IdempotencyKey, out var existingId) &&
            _byId.TryGetValue(existingId, out var existing))
        {
            return new GateSubmissionResponse(existing.GateItemId, existing.Status, existing.SubmittedAt);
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
            return new GateSubmissionResponse(winner.GateItemId, winner.Status, winner.SubmittedAt);
        }

        _byId[id] = record;

        eventRelay.Publish(new ServerEventEnvelope(
            Type: "gate.submission.created",
            SourceModule: proposal.ModuleId,
            Payload: new
            {
                gateItemId = id,
                resourceType = proposal.ResourceType,
                resourceId = proposal.ResourceId,
                status = record.Status,
            },
            Notification: new ServerEventNotification(
                Title: proposal.Title,
                Detail: $"Waiting for {deployment.ApproverTerm} in {deployment.GateTerm} ({id}).",
                Severity: "waiting",
                ActionIntent: new ServerNavIntent("gate-item", Id: id))));

        return new GateSubmissionResponse(id, record.Status, now);
    }

    public IReadOnlyList<GateSubmissionRecord> List() =>
        _byId.Values.OrderByDescending(r => r.SubmittedAt, StringComparer.Ordinal).ToList();

    public GateSubmissionRecord? Find(string gateItemId) =>
        _byId.TryGetValue(gateItemId, out var record) ? record : null;

    public async Task<(GateSubmissionRecord? Record, string? Error, int StatusCode)> DecideAsync(
        string gateItemId,
        GateDecisionRequest request,
        string approverSubject,
        string approverName,
        bool isHumanActor,
        CancellationToken cancellationToken)
    {
        if (!isHumanActor)
        {
            return (null, "Decisions belong to named people; automated or model-originated approvals are refused.", 403);
        }

        if (request.Decision is not ("approve" or "decline"))
        {
            return (null, "Decision must be 'approve' or 'decline'.", 400);
        }

        GateSubmissionRecord? current;
        GateAuditEntry decisionAudit;
        string now;
        string nextStatus;

        lock (_decisionLock)
        {
            if (!_byId.TryGetValue(gateItemId, out current))
                return (null, $"Submission '{gateItemId}' was not found.", 404);

            if (current.Status != "awaiting_approval")
                return (null, $"Submission '{gateItemId}' is already '{current.Status}'.", 409);

            now = DateTimeOffset.UtcNow.ToString("O");
            nextStatus = request.Decision == "approve" ? "approved" : "rejected";
            decisionAudit = new GateAuditEntry(
                $"aud-{Guid.NewGuid():N}",
                gateItemId,
                nextStatus,
                approverSubject,
                approverName,
                now,
                request.Comment);

            current = current with
            {
                Status = nextStatus,
                DecidedBySubject = approverSubject,
                DecidedByName = approverName,
                DecidedAt = now,
                DecisionComment = request.Comment,
                AuditTrail = [.. current.AuditTrail, decisionAudit],
            };
            _byId[gateItemId] = current;
        }

        var dispatched = false;
        if (nextStatus == "approved")
        {
            var effectPayload = new GateEffectCallbackPayload(
                gateItemId,
                decisionAudit.AuditId,
                current.Proposal.ModuleId,
                current.Proposal.ResourceType,
                current.Proposal.ResourceId,
                current.Proposal.Action,
                current.Proposal.DraftRef,
                current.Proposal.DraftHash,
                approverSubject,
                now);

            string? effectTarget = null;
            if (hostOptions.Value.ModuleBackends.TryGetValue(current.Proposal.ModuleId, out var backend) &&
                !string.IsNullOrWhiteSpace(backend.EffectCallbackUrl))
            {
                effectTarget = backend.EffectCallbackUrl;
                dispatched = await DispatchSignedEffectAsync(backend, effectPayload, cancellationToken);
            }
            else if (_inProcessHandlers.TryGetValue(current.Proposal.ModuleId, out var localHandler))
            {
                effectTarget = $"in-process:{current.Proposal.ModuleId}";
                dispatched = await localHandler(effectPayload, cancellationToken);
            }

            if (effectTarget is not null)
            {
                var effectAudit = new GateAuditEntry(
                    $"aud-{Guid.NewGuid():N}",
                    gateItemId,
                    dispatched ? "effect_executed" : "effect_failed",
                    "system:gate-dispatcher",
                    deployment.GateTerm,
                    DateTimeOffset.UtcNow.ToString("O"),
                    effectTarget);

                lock (_decisionLock)
                {
                    current = _byId[gateItemId] with
                    {
                        EffectDispatched = dispatched,
                        AuditTrail = [.. _byId[gateItemId].AuditTrail, effectAudit],
                    };
                    _byId[gateItemId] = current;
                }
            }
        }

        eventRelay.Publish(new ServerEventEnvelope(
            Type: "gate.decision.recorded",
            SourceModule: "gate",
            Payload: new
            {
                gateItemId,
                status = nextStatus,
                approved = nextStatus == "approved",
                decidedBy = approverName,
                effectDispatched = dispatched,
            },
            Notification: new ServerEventNotification(
                Title: current.Proposal.Title,
                Detail: $"{approverName} {(nextStatus == "approved" ? "approved" : "declined")} in {deployment.GateTerm}.",
                Severity: nextStatus == "approved" ? "success" : "error",
                ActionIntent: new ServerNavIntent("gate-item", Id: gateItemId))));

        return (current, null, 200);
    }

    public static string ComputeSignature(string secret, string body)
    {
        var key = Encoding.UTF8.GetBytes(secret);
        var data = Encoding.UTF8.GetBytes(body);
        var hash = HMACSHA256.HashData(key, data);
        return $"sha256={Convert.ToHexStringLower(hash)}";
    }

    private async Task<bool> DispatchSignedEffectAsync(
        ModuleBackendOptions backend,
        GateEffectCallbackPayload payload,
        CancellationToken cancellationToken)
    {
        var json = JsonSerializer.Serialize(payload, JsonOptions);
        using var message = new HttpRequestMessage(HttpMethod.Post, backend.EffectCallbackUrl)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json"),
        };
        message.Headers.Add("X-Dojo-Gate-Item-Id", payload.GateItemId);
        message.Headers.Add("X-Dojo-Audit-Id", payload.AuditId);
        if (!string.IsNullOrWhiteSpace(backend.EffectSigningSecret))
        {
            message.Headers.Add("X-Dojo-Signature-256", ComputeSignature(backend.EffectSigningSecret, json));
        }

        var client = httpClientFactory.CreateClient("GateEffectCallback");
        using var response = await client.SendAsync(message, cancellationToken);
        return response.IsSuccessStatusCode;
    }

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
}

internal static class GateProposalExtensions
{
    public static string resourceKey(this GateProposalRequest proposal) =>
        $"{proposal.ResourceType}:{proposal.ResourceId}";
}
