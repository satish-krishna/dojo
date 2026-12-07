using System.Diagnostics;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Dojo.Host.Identity;
using Dojo.Host.Options;
using Kata.Workflows;
using Microsoft.Extensions.Options;

namespace Dojo.Host.AgentRuns;

public sealed record AgentRunAnswerRequest(string AskId, IReadOnlyList<IReadOnlyList<string>> Answers);

public sealed record AgentRunDecideRequest(string PermissionId, bool Allow, string? Message);

public sealed record AgentRunSayRequest(string MessageId, string Text);

/// <summary>
/// The built-in agent runs module's API under <c>/api/modules/agent-runs</c>: the backend of
/// <c>@satish-krishna/kata-runner</c>'s <c>KataRunnerBackend</c>. Runs go through <see cref="IKataRunner"/> from
/// <c>Kata.Workflows</c>, which keeps <c>kata run</c>'s stdin open, so both of Kata's MCP tools work here: a question from
/// <c>ask_user</c> is answered with <c>answer</c>, a check from <c>approve_tool</c> is settled with <c>decide</c>.
/// </summary>
/// <remarks>
/// A run starts an agent on this machine with the permissions its run-spec asks for, so every call that starts or steers
/// one needs a person: a signed-in human when sign-in is configured, else a caller on this machine (the desktop sidecar
/// and local development). An agent caller may read runs, never start or steer them.
/// </remarks>
public static class AgentRunEndpoints
{
    /// <summary>Kata's run-spec shape (<c>schema/kata-runspec.schema.json</c>): <c>snake_case</c>, string enums.</summary>
    internal static readonly JsonSerializerOptions RunSpecJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.SnakeCaseLower, allowIntegerValues: false) },
    };

    public static void MapAgentRuns(this WebApplication app)
    {
        var runs = app.MapGroup($"/api/modules/{AgentRunTable.ModuleId}");

        runs.MapGet("/runs", (AgentRunTable table) => Results.Ok(table.List()));

        runs.MapGet("/runs/{runId}", (string runId, AgentRunTable table) =>
            table.Find(runId) is { } run ? Results.Ok(run.Info()) : Results.NotFound());

        runs.MapPost("/validate", async (JsonObject spec, HttpContext http, IKataValidator validator, IOptions<DojoHostOptions> options, CancellationToken ct) =>
        {
            if (Refusal(http, options.Value) is { } refused) return refused;
            if (ParseSpec(spec) is not { } parsed) return Results.Ok(new[] { "the run-spec is not in Kata's run-spec shape" });
            var result = await validator.ValidateAsync(parsed, cancellationToken: ct);
            return result.Status == KataValidationStatus.Error
                ? Results.Problem(title: "The run-spec could not be validated.", detail: string.Join(Environment.NewLine, result.Errors), statusCode: 503)
                : Results.Ok(result.Errors.Select(e => e.StartsWith("error: ", StringComparison.Ordinal) ? e["error: ".Length..] : e).ToArray());
        });

        runs.MapPost("/preview", async (JsonObject spec, HttpContext http, IKataPreviewer previewer, IOptions<DojoHostOptions> options, CancellationToken ct) =>
        {
            if (Refusal(http, options.Value) is { } refused) return refused;
            if (ParseSpec(spec) is not { } parsed) return Results.Problem(title: "The run-spec is not in Kata's run-spec shape.", statusCode: 400);
            var result = await previewer.PreviewAsync(parsed, ct);
            return result.Ok
                ? Results.Ok(result.Preview)
                : Results.Problem(title: "The run could not be previewed.", detail: string.Join(Environment.NewLine, result.Errors), statusCode: 503);
        });

        runs.MapPost("/runs", async (JsonObject spec, HttpContext http, AgentRunTable table, IOptions<DojoHostOptions> options, CancellationToken ct) =>
        {
            if (Refusal(http, options.Value) is { } refused) return refused;
            if (ParseSpec(spec) is not { } parsed) return Results.Problem(title: "The run-spec is not in Kata's run-spec shape.", statusCode: 400);
            try
            {
                var info = await table.StartAsync(parsed, spec, PersonName(http), ct);
                return Results.Created($"/api/modules/{AgentRunTable.ModuleId}/runs/{info.Id}", info);
            }
            catch (KataRunStartException e)
            {
                return Results.Problem(title: "The run could not be started.", detail: e.Message, statusCode: 503);
            }
        });

        runs.MapGet("/runs/{runId}/events", async (string runId, HttpContext http, AgentRunTable table, CancellationToken ct) =>
        {
            if (table.Find(runId) is not { } run)
            {
                http.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }

            http.Response.Headers.ContentType = "text/event-stream";
            http.Response.Headers.CacheControl = "no-cache";
            http.Response.Headers["X-Accel-Buffering"] = "no";

            var (past, live) = run.Follow();
            try
            {
                await http.Response.WriteAsync(": connected\n\n", ct);
                foreach (var line in past)
                {
                    await WriteEventAsync(http, line, ct);
                }

                await http.Response.Body.FlushAsync(ct);
                if (live is not null)
                {
                    await foreach (var line in live.ReadAllAsync(ct))
                    {
                        await WriteEventAsync(http, line, ct);
                        await http.Response.Body.FlushAsync(ct);
                    }
                }

                // The stream is whole: tell the browser not to reconnect and replay it again.
                await http.Response.WriteAsync("event: end\ndata: {}\n\n", ct);
                await http.Response.Body.FlushAsync(ct);
            }
            catch (OperationCanceledException)
            {
                // The reader went away.
            }
            finally
            {
                if (live is not null) run.Unfollow(live);
            }
        });

        runs.MapPost("/runs/{runId}/answer", (string runId, AgentRunAnswerRequest request, HttpContext http, AgentRunTable table, IOptions<DojoHostOptions> options, CancellationToken ct) =>
            Steer(http, options.Value, table, runId, run => run.Kata.AnswerAsync(request.AskId, request.Answers, ct)));

        runs.MapPost("/runs/{runId}/decide", (string runId, AgentRunDecideRequest request, HttpContext http, AgentRunTable table, IOptions<DojoHostOptions> options, CancellationToken ct) =>
            Steer(http, options.Value, table, runId, run => run.Kata.DecideAsync(request.PermissionId, request.Allow, request.Message, ct)));

        runs.MapPost("/runs/{runId}/say", (string runId, AgentRunSayRequest request, HttpContext http, AgentRunTable table, IOptions<DojoHostOptions> options, CancellationToken ct) =>
            Steer(http, options.Value, table, runId, run => run.Kata.SayAsync(request.MessageId, request.Text, ct)));

        runs.MapPost("/runs/{runId}/cancel", (string runId, HttpContext http, AgentRunTable table, IOptions<DojoHostOptions> options) =>
            Steer(http, options.Value, table, runId, run =>
            {
                // The engine's own cancel takes a few seconds; the run's events report how it ended.
                _ = run.Kata.CancelAsync();
                return Task.CompletedTask;
            }));

        runs.MapGet("/catalog", async (string workdir, HttpContext http, IOptions<KataOptions> kata, IOptions<DojoHostOptions> options, CancellationToken ct) =>
        {
            if (Refusal(http, options.Value) is { } refused) return refused;
            return await CatalogAsync(kata.Value, workdir, ct);
        });
    }

    private static async Task<IResult> Steer(HttpContext http, DojoHostOptions options, AgentRunTable table, string runId, Func<AgentRun, Task> call)
    {
        if (Refusal(http, options) is { } refused) return refused;
        if (table.Find(runId) is not { } run) return Results.NotFound();
        if (!run.TakesControl) return Results.Problem(title: "The run has ended.", statusCode: 409);
        try
        {
            await call(run);
            return Results.Accepted();
        }
        catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException or IOException or ArgumentException)
        {
            return Results.Problem(title: "The run did not take the request.", detail: e.Message, statusCode: 409);
        }
    }

    internal static KataRunSpec? ParseSpec(JsonObject spec)
    {
        try
        {
            return spec.Deserialize<KataRunSpec>(RunSpecJson);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>Null when the caller may start and steer runs, else the refusal to send.</summary>
    /// <summary>
    /// Only a person starts or steers a run: answers and approvals are a person's decisions. Without an identity provider
    /// the host's local scheme makes the desktop window (it presents the per-launch secret) the person and every other
    /// local caller an agent, so an agent on the machine cannot answer its own questions or approve its own tool calls.
    /// </summary>
    internal static IResult? Refusal(HttpContext http, DojoHostOptions options)
    {
        if (DojoActor.IsPerson(http.User)) return null;
        return http.User.Identity?.IsAuthenticated == true
            ? Results.Problem(title: "Only a person can start or steer a run.", statusCode: 403)
            : Results.Problem(title: "Sign in to start or steer a run.", statusCode: 401);
    }

    private static string? PersonName(HttpContext http) =>
        http.User.Identity?.IsAuthenticated == true
            ? http.User.FindFirstValue("name") ?? http.User.Identity.Name ?? http.User.FindFirstValue("sub")
            : null;

    private static async Task WriteEventAsync(HttpContext http, string line, CancellationToken ct)
    {
        // A Kata event is one JSON line, so it is one SSE data line as printed.
        await http.Response.WriteAsync($"data: {line}\n\n", ct);
    }

    /// <summary><c>kata catalog</c> run in the workdir: the skills and plugins a run there can be given.</summary>
    private static async Task<IResult> CatalogAsync(KataOptions kata, string workdir, CancellationToken ct)
    {
        if (KataBinary.Resolve(kata) is not { } binary)
            return Results.Problem(title: KataBinary.NotFoundMessage, statusCode: 503);
        var folder = Path.IsPathRooted(workdir) || string.IsNullOrWhiteSpace(kata.Workdir) ? workdir : Path.Combine(kata.Workdir, workdir);
        if (!Directory.Exists(folder))
            return Results.Ok(Array.Empty<object>());

        var start = new ProcessStartInfo(binary, "catalog")
        {
            WorkingDirectory = folder,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        try
        {
            using var process = Process.Start(start) ?? throw new InvalidOperationException("kata did not start");
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(30));
            var output = process.StandardOutput.ReadToEndAsync(timeout.Token);
            _ = process.StandardError.ReadToEndAsync(timeout.Token);
            try
            {
                await process.WaitForExitAsync(timeout.Token);
            }
            catch (OperationCanceledException)
            {
                process.Kill(entireProcessTree: true);
                throw;
            }

            var text = await output;
            return process.ExitCode == 0 && JsonNode.Parse(text) is JsonArray entries
                ? Results.Ok(entries)
                : Results.Problem(title: "The catalog could not be read.", statusCode: 503);
        }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or JsonException or OperationCanceledException)
        {
            return Results.Problem(title: "The catalog could not be read.", detail: e.Message, statusCode: 503);
        }
    }
}
