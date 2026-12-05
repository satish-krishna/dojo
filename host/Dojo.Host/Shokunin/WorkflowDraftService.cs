using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dojo.Host.Events;
using Dojo.Host.Gate;
using Dojo.Host.Options;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Shokunin.Modules.Definitions.Domain;
using Shokunin.Statecharts.Definition;
using Shokunin.Workflows.Loading;

namespace Dojo.Host.Shokunin;

public sealed record WorkflowDraftRequest(
    string Operation,
    string DefinitionId,
    string Kind,
    string? Text,
    int? Version);

public sealed record WorkflowDraftResponse(
    string DraftRef,
    string DraftHash,
    string Operation,
    string DefinitionId,
    string Kind,
    int? Version,
    string ResourceType,
    string Action,
    string Title,
    string Summary,
    GatePreview Preview);

internal sealed record StagedWorkflowDraft(
    string DraftRef,
    string DraftHash,
    string Operation,
    string DefinitionId,
    DefinitionKind Kind,
    string? Text,
    int? Version,
    string CreatedBy);

/// <summary>
/// Stages content-hashed workflow and statechart publish/deprecation drafts without mutating Shokunin's live catalog,
/// and applies the approved mutation exclusively when invoked by <see cref="GateService"/> after a named human approves.
/// </summary>
public sealed class WorkflowDraftService(
    IServiceScopeFactory scopeFactory,
    EventRelayHub eventRelay,
    IOptions<DojoHostOptions> hostOptions,
    IHttpClientFactory httpClientFactory)
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly ConcurrentDictionary<string, StagedWorkflowDraft> _drafts = new(StringComparer.Ordinal);

    public (WorkflowDraftResponse? Response, string? Error, int StatusCode) StageDraft(
        WorkflowDraftRequest request,
        string actorSubject)
    {
        var operation = (request.Operation ?? string.Empty).Trim().ToLowerInvariant();
        if (operation is not ("publish" or "deprecate"))
        {
            return (null, "Operation must be 'publish' or 'deprecate'.", 400);
        }

        var id = (request.DefinitionId ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(id))
        {
            return (null, "DefinitionId is required.", 400);
        }

        var reserved = PlatformEntityGuard.CheckDefinition(id, request.Text);
        if (reserved is not null)
        {
            return (null, reserved, 403);
        }

        if (!TryParseKind(request.Kind, out var kind))
        {
            return (null, "Kind must be 'Workflow' or 'Statechart'.", 400);
        }

        string canonicalPayload;
        string title;
        string summary;
        string action;
        string previewMarkdown;

        if (operation == "publish")
        {
            if (string.IsNullOrWhiteSpace(request.Text))
            {
                return (null, "Definition text is required when staging a publish draft.", 400);
            }

            // Validate against the real Shokunin loader before opening a Gate proposal when running embedded.
            if (hostOptions.Value.Shokunin.IsEmbedded)
            {
                var validationError = ValidateDefinition(kind, request.Text);
                if (validationError is not null)
                {
                    return (null, validationError, 400);
                }
            }

            canonicalPayload = $"publish:{kind}:{id}:{request.Text}";
            action = "publish";
            title = $"Publish {kind.ToString().ToLowerInvariant()} '{id}'";
            summary = $"Proposed new version of {kind.ToString().ToLowerInvariant()} definition '{id}'.";
            previewMarkdown = $"### {title}\n\n```json\n{request.Text.Trim()}\n```";
        }
        else
        {
            if (request.Version is null or <= 0)
            {
                return (null, "A positive Version is required when staging a deprecate draft.", 400);
            }

            canonicalPayload = $"deprecate:{kind}:{id}:v{request.Version}";
            action = "delete";
            title = $"Deprecate {kind.ToString().ToLowerInvariant()} '{id}' v{request.Version}";
            summary = $"Mark version {request.Version} of '{id}' as deprecated so new runs cannot pin to it.";
            previewMarkdown = $"### {title}\n\n- **Definition:** `{id}`\n- **Kind:** `{kind}`\n- **Version:** `v{request.Version}`\n- **Effect:** Marks this version deprecated while preserving in-flight instances.";
        }

        var draftRef = $"wf-draft-{Guid.NewGuid():N}";
        var draftHash = $"sha256:{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonicalPayload)))}";

        _drafts[draftRef] = new StagedWorkflowDraft(
            draftRef,
            draftHash,
            operation,
            id,
            kind,
            request.Text,
            request.Version,
            actorSubject);

        var resourceType = kind == DefinitionKind.Statechart ? "workflow.statechart" : "workflow.definition";
        var previewElement = JsonSerializer.SerializeToElement(previewMarkdown, JsonOptions);

        return (
            new WorkflowDraftResponse(
                draftRef,
                draftHash,
                operation,
                id,
                kind.ToString(),
                request.Version,
                resourceType,
                action,
                title,
                summary,
                new GatePreview("markdown", previewElement)),
            null,
            201);
    }

    public async Task<bool> ApplyApprovedEffectAsync(
        GateEffectCallbackPayload payload,
        CancellationToken cancellationToken)
    {
        if (!_drafts.TryGetValue(payload.DraftRef, out var draft))
        {
            return false;
        }

        if (!string.Equals(draft.DraftHash, payload.DraftHash, StringComparison.Ordinal))
        {
            return false;
        }

        var options = hostOptions.Value.Shokunin;
        bool applied;
        int? resultingVersion = draft.Version;

        if (options.IsEmbedded)
        {
            using var scope = scopeFactory.CreateScope();
            if (draft.Operation == "publish")
            {
                var publisher = scope.ServiceProvider.GetRequiredService<DefinitionPublisher>();
                var result = await publisher.Publish(
                    new DefinitionDraft(draft.DefinitionId, draft.Kind, draft.Text!, payload.ApprovedBySubject),
                    cancellationToken);
                applied = result.IsSuccess && result.Value is not null;
                resultingVersion = result.Value?.Record.Version;
            }
            else
            {
                var store = scope.ServiceProvider.GetRequiredService<IDefinitionStore>();
                var result = await store.Deprecate(draft.DefinitionId, draft.Version!.Value, cancellationToken);
                applied = result.IsSuccess;
            }
        }
        else
        {
            (applied, resultingVersion) = await ForwardToRemoteAsync(options, draft, cancellationToken);
        }

        if (applied)
        {
            _drafts.TryRemove(payload.DraftRef, out _);
            eventRelay.Publish(new ServerEventEnvelope(
                Type: "workflows.definition.updated",
                SourceModule: "workflows",
                Payload: new
                {
                    operation = draft.Operation,
                    definitionId = draft.DefinitionId,
                    kind = draft.Kind.ToString(),
                    version = resultingVersion,
                    approvedBy = payload.ApprovedBySubject,
                }));
        }

        return applied;
    }

    private string? ValidateDefinition(DefinitionKind kind, string text)
    {
        try
        {
            using var scope = scopeFactory.CreateScope();
            if (kind == DefinitionKind.Workflow)
            {
                scope.ServiceProvider.GetRequiredService<ShokuninDefinitionLoader>().Load(text);
            }
            else
            {
                scope.ServiceProvider.GetRequiredService<StatechartLoader>().Load(text);
            }

            return null;
        }
        catch (Exception ex)
        {
            return $"Definition validation failed: {ex.Message}";
        }
    }

    private async Task<(bool Applied, int? Version)> ForwardToRemoteAsync(
        ShokuninOptions options,
        StagedWorkflowDraft draft,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(options.RemoteUrl))
        {
            return (false, null);
        }

        var baseUrl = options.RemoteUrl.TrimEnd('/');
        var client = httpClientFactory.CreateClient("ShokuninRemote");

        HttpRequestMessage req;
        if (draft.Operation == "publish")
        {
            var body = JsonSerializer.Serialize(new
            {
                id = draft.DefinitionId,
                kind = draft.Kind.ToString().ToLowerInvariant(),
                text = draft.Text,
            }, JsonOptions);
            req = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/v1/definitions")
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json"),
            };
        }
        else
        {
            req = new HttpRequestMessage(
                HttpMethod.Post,
                $"{baseUrl}/v1/definitions/{Uri.EscapeDataString(draft.DefinitionId)}/versions/{draft.Version}/deprecate");
        }

        using (req)
        {
            if (!string.IsNullOrWhiteSpace(options.RemoteBearerToken))
            {
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.RemoteBearerToken);
            }

            using var response = await client.SendAsync(req, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return (false, null);
            }

            if (draft.Operation == "publish")
            {
                try
                {
                    var json = await response.Content.ReadFromJsonAsync<JsonElement>(JsonOptions, cancellationToken);
                    if (json.TryGetProperty("version", out var v) && v.TryGetInt32(out var ver))
                    {
                        return (true, ver);
                    }
                }
                catch
                {
                    // Treat 2xx publish as succeeded even if version property is absent.
                }
            }

            return (true, draft.Version);
        }
    }

    private static bool TryParseKind(string? raw, out DefinitionKind kind)
    {
        if (string.Equals(raw, "workflow", StringComparison.OrdinalIgnoreCase))
        {
            kind = DefinitionKind.Workflow;
            return true;
        }

        if (string.Equals(raw, "statechart", StringComparison.OrdinalIgnoreCase))
        {
            kind = DefinitionKind.Statechart;
            return true;
        }

        kind = default;
        return false;
    }
}
