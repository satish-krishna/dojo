using System.Text.Json.Nodes;
using Dojo.Host.AgentRuns;
using Dojo.Host.Options;
using Kata.Workflows;
using Microsoft.Extensions.Options;

namespace Dojo.Host.Knowledge;

/// <summary>A change edit the change screens ask for: a <c>HoshinAction</c> such as <c>acceptPlan</c>.</summary>
public sealed record RepositoryChangeSetRequest(string Action);

/// <summary>
/// The hoshin changes of a <c>repository</c> Knowledge Base source, under
/// <c>/api/modules/knowledge/systems/{systemId}/changes</c>: the backend of <c>@satish-krishna/kata-runner</c>'s
/// <c>KataChangesBackend</c>, over <see cref="IKataChanges"/> (<c>kata changes</c>) in the source's work tree. Every
/// decision (a change's stage, the actions it offers, the run-spec of each hoshin skill run) is Kata's; the host only
/// picks the folder, by system, so a browser never names a path on the host. The runs themselves start through the agent
/// runs API, like any other run.
/// </summary>
/// <remarks>
/// Reading the changes is open to whoever may read the Knowledge Base. Accepting or rejecting a document, running the
/// plugin's checks and composing a run are a person's, as starting a run is (<see cref="AgentRunEndpoints.Refusal"/>).
/// </remarks>
public static class RepositoryChangesEndpoints
{
    /// <summary>The edits <c>kata changes set</c> makes, by the change screens' action names.</summary>
    private static readonly Dictionary<string, KataChangeEdit> Edits = new(StringComparer.Ordinal)
    {
        ["acceptIntent"] = KataChangeEdit.AcceptIntent,
        ["rejectIntent"] = KataChangeEdit.RejectIntent,
        ["acceptSpec"] = KataChangeEdit.AcceptSpec,
        ["rejectSpec"] = KataChangeEdit.RejectSpec,
        ["acceptPlan"] = KataChangeEdit.AcceptPlan,
        ["rejectPlan"] = KataChangeEdit.RejectPlan,
    };

    public static void MapRepositoryChanges(this RouteGroupBuilder kb)
    {
        var changes = kb.MapGroup("/systems/{systemId}/changes");

        changes.MapGet("/ready", async (string systemId, KnowledgeService svc, IKataChanges kata, CancellationToken ct) =>
        {
            var (root, _) = await svc.RepositoryWorkTreeAsync(systemId, ct);
            return Answer(await kata.ReadyAsync(root, ct));
        });

        changes.MapGet("/repo", async (string systemId, KnowledgeService svc, IKataChanges kata, CancellationToken ct) =>
            await InWorkTree(systemId, svc, ct, root => kata.RepoAsync(root, ct)));

        changes.MapGet("/context", async (string systemId, KnowledgeService svc, IKataChanges kata, CancellationToken ct) =>
            await InWorkTree(systemId, svc, ct, root => kata.ContextAsync(root, ct)));

        changes.MapGet("/{system}/{change}/diff", async (string systemId, string system, string change, KnowledgeService svc, IKataChanges kata, CancellationToken ct) =>
            await InWorkTree(systemId, svc, ct, root => kata.DiffAsync(root, system, change, ct)));

        changes.MapGet("/{system}/{change}", async (string systemId, string system, string change, KnowledgeService svc, IKataChanges kata, CancellationToken ct) =>
            await InWorkTree(systemId, svc, ct, root => kata.ShowAsync(root, system, change, ct)));

        changes.MapPost("/{system}/{change}/set", async (string systemId, string system, string change, RepositoryChangeSetRequest request, HttpContext http, KnowledgeService svc, IKataChanges kata, IOptions<DojoHostOptions> options, CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            if (!Edits.TryGetValue(request.Action ?? string.Empty, out var edit))
                return Results.Problem(title: $"'{request.Action}' is not an edit Kata makes without a run.", statusCode: 400);
            return await InWorkTree(systemId, svc, ct, root => kata.SetAsync(root, system, change, edit, ct));
        });

        changes.MapPost("/{system}/{change}/check", async (string systemId, string system, string change, HttpContext http, KnowledgeService svc, IKataChanges kata, IOptions<DojoHostOptions> options, CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            return await InWorkTree(systemId, svc, ct, root => kata.CheckAsync(root, system, change, ct));
        });

        // The body is { request: HoshinRunRequest }, such as { request: { kind: "newChange", system, description } }.
        changes.MapPost("/runspec", async (string systemId, JsonObject body, HttpContext http, KnowledgeService svc, IKataChanges kata, IOptions<DojoHostOptions> options, CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            if (body["request"] is not JsonObject request)
                return Results.Problem(title: "The body names no run request.", statusCode: 400);
            return await InWorkTree(systemId, svc, ct, root => kata.RunSpecAsync(root, (JsonObject)request.DeepClone(), ct));
        });
    }

    private static async Task<IResult> InWorkTree(
        string systemId, KnowledgeService svc, CancellationToken ct, Func<string, Task<KataChangesResult>> call)
    {
        var (root, error) = await svc.RepositoryWorkTreeAsync(systemId, ct);
        if (root is null) return Results.Problem(title: error ?? "The repository could not be opened.", statusCode: 404);
        return Answer(await call(root));
    }

    /// <summary>
    /// Kata's answer as it printed it, or its refusal: exit 1 is an edit or run the change does not offer (409), exit 2 a
    /// folder, system or change that cannot be read (400), and no exit code a binary that did not start (503).
    /// </summary>
    private static IResult Answer(KataChangesResult result)
    {
        if (result.Ok) return Results.Json(result.Answer);
        var detail = string.Join(Environment.NewLine, result.Errors);
        return result.ExitCode switch
        {
            1 => Results.Problem(title: "The change does not offer that.", detail: detail, statusCode: 409),
            2 => Results.Problem(title: "The repository could not be read.", detail: detail, statusCode: 400),
            _ => Results.Problem(title: "Kata could not run.", detail: detail, statusCode: 503),
        };
    }
}
