using System.Text.Json.Nodes;
using Dojo.Host.AgentRuns;
using Dojo.Host.Options;
using Kata.Workflows;
using Microsoft.Extensions.Options;

namespace Dojo.Host.Changes;

/// <summary>A change edit the change screens ask for: a <c>HoshinAction</c> such as <c>acceptPlan</c>.</summary>
public sealed record RepositoryChangeSetRequest(string Action);

/// <summary>
/// The Hoshin SDLC changes module API under <c>/api/modules/changes</c>: manages user-cloned repositories in
/// <c>&lt;dataDir&gt;/repos/&lt;repoId&gt;/</c> and backs <c>@satish-krishna/kata-runner</c>'s <c>KataChangesBackend</c>
/// over <see cref="IKataChanges"/> (<c>kata changes</c>). Every decision (a change's stage, the actions it offers, the
/// run-spec of each Hoshin skill run) is Kata's; the host resolves the cloned folder by its slug id so a browser never
/// names an arbitrary path on the host.
/// </summary>
public static class ChangesEndpoints
{
    private static readonly Dictionary<string, KataChangeEdit> Edits = new(StringComparer.Ordinal)
    {
        ["acceptIntent"] = KataChangeEdit.AcceptIntent,
        ["rejectIntent"] = KataChangeEdit.RejectIntent,
        ["acceptSpec"] = KataChangeEdit.AcceptSpec,
        ["rejectSpec"] = KataChangeEdit.RejectSpec,
        ["acceptPlan"] = KataChangeEdit.AcceptPlan,
        ["rejectPlan"] = KataChangeEdit.RejectPlan,
    };

    public static void MapChanges(this WebApplication app)
    {
        var changes = app.MapGroup("/api/modules/changes");

        changes.MapGet("/repos", async (ChangesRepositoryService repos, CancellationToken ct) =>
            Results.Ok(await repos.ListAsync(ct)));

        changes.MapPost("/repos/clone", async (
            CloneRepositoryRequest request,
            HttpContext http,
            ChangesRepositoryService repos,
            IOptions<DojoHostOptions> options,
            CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            var outcome = await repos.CloneAsync(request, ct);
            return outcome.Error is not null || outcome.Repository is null
                ? Results.Problem(title: outcome.Error ?? "Could not clone the repository.", statusCode: outcome.StatusCode)
                : Results.Created($"/api/modules/changes/repos/{outcome.Repository.Id}", outcome.Repository);
        });

        var repo = changes.MapGroup("/repos/{repoId}");

        repo.MapGet("/ready", async (string repoId, ChangesRepositoryService repos, IKataChanges kata, CancellationToken ct) =>
        {
            var root = repos.ResolveWorkTree(repoId);
            return Answer(await kata.ReadyAsync(root, ct));
        });

        repo.MapGet("/repo", async (string repoId, ChangesRepositoryService repos, IKataChanges kata, CancellationToken ct) =>
            await InWorkTree(repoId, repos, root => kata.RepoAsync(root, ct)));

        repo.MapGet("/context", async (string repoId, ChangesRepositoryService repos, IKataChanges kata, CancellationToken ct) =>
            await InWorkTree(repoId, repos, root => kata.ContextAsync(root, ct)));

        repo.MapGet("/{system}/{change}/diff", async (string repoId, string system, string change, ChangesRepositoryService repos, IKataChanges kata, CancellationToken ct) =>
            await InWorkTree(repoId, repos, root => kata.DiffAsync(root, system, change, ct)));

        repo.MapGet("/{system}/{change}", async (string repoId, string system, string change, ChangesRepositoryService repos, IKataChanges kata, CancellationToken ct) =>
            await InWorkTree(repoId, repos, root => kata.ShowAsync(root, system, change, ct)));

        repo.MapPost("/{system}/{change}/set", async (
            string repoId,
            string system,
            string change,
            RepositoryChangeSetRequest request,
            HttpContext http,
            ChangesRepositoryService repos,
            IKataChanges kata,
            IOptions<DojoHostOptions> options,
            CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            if (!Edits.TryGetValue(request.Action ?? string.Empty, out var edit))
                return Results.Problem(title: $"'{request.Action}' is not an edit Kata makes without a run.", statusCode: 400);
            return await InWorkTree(repoId, repos, root => kata.SetAsync(root, system, change, edit, ct));
        });

        repo.MapDelete("/{system}/{change}", async (
            string repoId,
            string system,
            string change,
            HttpContext http,
            ChangesRepositoryService repos,
            IKataChanges kata,
            IOptions<DojoHostOptions> options,
            CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            return await InWorkTree(repoId, repos, root => kata.DeleteAsync(root, system, change, ct));
        });

        repo.MapPost("/{system}/{change}/check", async (
            string repoId,
            string system,
            string change,
            HttpContext http,
            ChangesRepositoryService repos,
            IKataChanges kata,
            IOptions<DojoHostOptions> options,
            CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            return await InWorkTree(repoId, repos, root => kata.CheckAsync(root, system, change, ct));
        });

        repo.MapPost("/runspec", async (
            string repoId,
            JsonObject body,
            HttpContext http,
            ChangesRepositoryService repos,
            JiraSettingsService jira,
            IKataChanges kata,
            IOptions<DojoHostOptions> options,
            CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            if (body["request"] is not JsonObject request)
                return Results.Problem(title: "The body names no run request.", statusCode: 400);
            return await InWorkTree(repoId, repos, root => kata.RunSpecAsync(root, (JsonObject)request.DeepClone(), jira.Access(), ct));
        });

        // Optional Jira integration (Kata 4.9.0): off until the person switches it on. Settings live in
        // <dataDir>/repos/jira-settings.json (never holding a token); tokens go directly to kata stdin / OS keychain.
        var jiraGlobal = changes.MapGroup("/jira");

        jiraGlobal.MapGet("/settings", (JiraSettingsService jira) => Results.Ok(jira.Get()));

        jiraGlobal.MapPut("/settings", (
            JiraSettingsDto request,
            HttpContext http,
            JiraSettingsService jira,
            IOptions<DojoHostOptions> options) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            return Results.Ok(jira.Save(request));
        });

        jiraGlobal.MapPost("/token", async (
            SaveJiraTokenRequest request,
            HttpContext http,
            IKataChanges kata,
            IOptions<DojoHostOptions> options,
            CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            var host = (request.Host ?? string.Empty).Trim();
            if (string.IsNullOrWhiteSpace(host))
                return Results.Problem(title: "A Jira site address is required.", statusCode: 400);
            return Answer(await kata.TicketLoginAsync(host, request.Token ?? string.Empty, ct));
        });

        var repoJira = repo.MapGroup("/jira");

        repoJira.MapGet("/status", async (
            string repoId,
            ChangesRepositoryService repos,
            JiraSettingsService jira,
            IKataChanges kata,
            CancellationToken ct) =>
            await InWorkTree(repoId, repos, root => kata.TicketStatusAsync(root, jira.Access(), ct)));

        repoJira.MapGet("/{system}/tickets/{key}", async (
            string repoId,
            string system,
            string key,
            ChangesRepositoryService repos,
            JiraSettingsService jira,
            IKataChanges kata,
            CancellationToken ct) =>
            await InWorkTree(repoId, repos, root => kata.TicketShowAsync(root, system, key, jira.Access(), ct)));

        repoJira.MapGet("/{system}/tickets/{key}/transitions", async (
            string repoId,
            string system,
            string key,
            ChangesRepositoryService repos,
            JiraSettingsService jira,
            IKataChanges kata,
            CancellationToken ct) =>
            await InWorkTree(repoId, repos, root => kata.TicketTransitionsAsync(root, system, key, jira.Access(), ct)));

        repoJira.MapPost("/{system}/tickets/{key}/move", async (
            string repoId,
            string system,
            string key,
            MoveJiraTicketRequest request,
            HttpContext http,
            ChangesRepositoryService repos,
            JiraSettingsService jira,
            IKataChanges kata,
            IOptions<DojoHostOptions> options,
            CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            var transition = (request.Transition ?? string.Empty).Trim();
            if (string.IsNullOrWhiteSpace(transition))
                return Results.Problem(title: "A Jira transition name or id is required.", statusCode: 400);
            return await InWorkTree(repoId, repos, root => kata.TicketMoveAsync(root, system, key, transition, jira.Access(), ct));
        });

        repoJira.MapPut("/{system}/site", async (
            string repoId,
            string system,
            SaveJiraSiteRequest request,
            HttpContext http,
            ChangesRepositoryService repos,
            JiraSettingsService jira,
            IKataChanges kata,
            IOptions<DojoHostOptions> options,
            CancellationToken ct) =>
        {
            if (AgentRunEndpoints.Refusal(http, options.Value) is { } refused) return refused;
            var host = (request.Host ?? string.Empty).Trim();
            if (string.IsNullOrWhiteSpace(host))
                return Results.Problem(title: "A Jira site address is required.", statusCode: 400);
            var project = string.IsNullOrWhiteSpace(request.Project) ? null : request.Project.Trim();
            return await InWorkTree(repoId, repos, root => kata.TicketSiteAsync(root, system, host, project, jira.Access(), ct));
        });

        repoJira.MapGet("/{system}/whoami", async (
            string repoId,
            string system,
            ChangesRepositoryService repos,
            JiraSettingsService jira,
            IKataChanges kata,
            CancellationToken ct) =>
            await InWorkTree(repoId, repos, root => kata.TicketWhoamiAsync(root, system, jira.Access(), ct)));
    }

    private static async Task<IResult> InWorkTree(
        string repoId, ChangesRepositoryService repos, Func<string, Task<KataChangesResult>> call)
    {
        var root = repos.ResolveWorkTree(repoId);
        if (root is null) return Results.Problem(title: $"Repository '{repoId}' was not found in the repos folder.", statusCode: 404);
        return Answer(await call(root));
    }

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
