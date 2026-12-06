using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Dojo.Host.Identity;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>Runs on a Unix shell only: the fake kata binary is a POSIX script.</summary>
public sealed class UnixFactAttribute : FactAttribute
{
    public UnixFactAttribute()
    {
        if (OperatingSystem.IsWindows())
        {
            Skip = "The fake kata binary (fixtures/fake-kata.sh) needs a POSIX shell.";
        }
    }
}

/// <summary>
/// The agent runs API end to end: Dojo.Host drives a fake <c>kata</c> through <c>Kata.Workflows</c>' real
/// <c>ProcessKataRunner</c>, so a question from Kata's <c>ask_user</c> tool and a check from its <c>approve_tool</c> tool
/// both reach the run's event stream and are settled through the API, the way the run screens do it.
/// </summary>
public sealed class AgentRunsTests
{
    private const string Base = "/api/modules/agent-runs";

    private static string RepoPath(params string[] segments)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "shell", "deployments")))
        {
            dir = dir.Parent;
        }

        Assert.NotNull(dir);
        return Path.Combine([dir!.FullName, .. segments]);
    }

    private static string FakeKata()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "fixtures", "fake-kata.sh");
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }

        return path;
    }

    private const string DesktopSecret = "desktop-secret-for-run-tests";

    private static WebApplicationFactory<Program> CreateFactory(string? binaryPath = null, bool hostScheme = false)
    {
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("Host:Shokunin:DataPath", Path.Combine(Path.GetTempPath(), $"dojo-shokunin-runtest-{Guid.NewGuid():N}"));
            builder.ConfigureAppConfiguration((_, config) =>
            {
                config.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Host:DeploymentPath"] = RepoPath("shell", "deployments", "dojo"),
                    ["Host:DeploymentsRootPath"] = RepoPath("shell", "deployments"),
                    ["Host:ValidateBrandOnStartup"] = "true",
                    ["Kata:BinaryPath"] = binaryPath ?? FakeKata(),
                    ["Host:Auth:DesktopSecret"] = DesktopSecret,
                });
            });
            if (hostScheme) return;
            builder.ConfigureServices(services =>
            {
                services.AddAuthentication("RunTest")
                    .AddScheme<AuthenticationSchemeOptions, RunTestAuthHandler>("RunTest", _ => { });
            });
        });
    }

    private static JsonObject Spec(string task, string workdir) => new()
    {
        ["schema"] = 1,
        ["name"] = $"sample-{task}",
        ["task"] = task,
        ["workdir"] = workdir,
        ["identity"] = new JsonObject { ["mode"] = "append", ["system_prompt"] = null },
        ["skills"] = new JsonArray(),
        ["plugins"] = new JsonObject(),
        ["model"] = new JsonObject { ["id"] = null },
        ["leash"] = new JsonObject { ["max_turns"] = null, ["timeout_secs"] = null, ["max_budget_usd"] = null, ["isolation"] = "none" },
        ["auth"] = new JsonObject { ["bare"] = true, ["token_env"] = null },
        ["interactive"] = new JsonObject { ["enabled"] = true, ["answer_timeout_secs"] = null },
        ["permissions"] = new JsonObject { ["mode"] = "prompt", ["allow"] = new JsonArray(), ["deny"] = new JsonArray(), ["unmatched"] = "ask" },
    };

    private static string Workdir()
    {
        var dir = Path.Combine(Path.GetTempPath(), $"dojo-agent-run-{Guid.NewGuid():N}");
        Directory.CreateDirectory(dir);
        return dir;
    }

    private static HttpClient Person(WebApplicationFactory<Program> factory)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-User", "alex");
        return client;
    }

    private static async Task<string> StartAsync(HttpClient client, string task)
    {
        var response = await client.PostAsJsonAsync($"{Base}/runs", Spec(task, Workdir()));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var info = await response.Content.ReadFromJsonAsync<JsonObject>();
        Assert.Equal($"sample-{task}", info!["name"]!.GetValue<string>());
        Assert.Equal("Alex Rivera", info["startedBy"]!.GetValue<string>());
        return info["id"]!.GetValue<string>();
    }

    /// <summary>Reads the run's SSE stream until <paramref name="until"/> has arrived, and returns the event types seen.</summary>
    private static async Task<List<JsonObject>> ReadEventsAsync(HttpClient client, string runId, Func<JsonObject, bool> until)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        using var request = new HttpRequestMessage(HttpMethod.Get, $"{Base}/runs/{runId}/events");
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        Assert.Equal("text/event-stream", response.Content.Headers.ContentType?.MediaType);
        using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(timeout.Token));
        var seen = new List<JsonObject>();
        while (await reader.ReadLineAsync(timeout.Token) is { } line)
        {
            if (!line.StartsWith("data: ", StringComparison.Ordinal) || line == "data: {}") continue;
            var ev = JsonNode.Parse(line["data: ".Length..])!.AsObject();
            seen.Add(ev);
            if (until(ev)) break;
        }

        return seen;
    }

    private static async Task<string> StateAsync(HttpClient client, string runId, string expected)
    {
        var deadline = DateTime.UtcNow.AddSeconds(20);
        string state;
        do
        {
            var info = await client.GetFromJsonAsync<JsonObject>($"{Base}/runs/{runId}");
            state = info!["state"]!.GetValue<string>();
            if (state == expected) break;
            await Task.Delay(50);
        }
        while (DateTime.UtcNow < deadline);

        return state;
    }

    [UnixFact]
    public async Task AnAskUserQuestionPausesTheRunAndTheAnswerResumesIt()
    {
        await using var factory = CreateFactory();
        var client = Person(factory);
        var runId = await StartAsync(client, "ask");

        var first = await ReadEventsAsync(client, runId, ev => ev["type"]!.GetValue<string>() == "ask.requested");
        Assert.Equal("run.started", first[0]["type"]!.GetValue<string>());
        Assert.Equal("awaiting", await StateAsync(client, runId, "awaiting"));

        var answer = await client.PostAsJsonAsync($"{Base}/runs/{runId}/answer", new { askId = "q1", answers = new[] { new[] { "JWT" } } });
        Assert.Equal(HttpStatusCode.Accepted, answer.StatusCode);

        // A reader that comes late gets the whole run from its first event, then the stream ends.
        var all = await ReadEventsAsync(client, runId, ev => ev["type"]!.GetValue<string>() == "run.completed");
        Assert.Equal(["run.started", "ask.requested", "ask.answered", "run.completed"], all.Select(e => e["type"]!.GetValue<string>()));
        Assert.Equal("JWT", all[2]["answers"]![0]![0]!.GetValue<string>());
        Assert.Equal("success", await StateAsync(client, runId, "success"));
    }

    [UnixFact]
    public async Task AnApproveToolCheckIsDecidedThroughTheApi()
    {
        await using var factory = CreateFactory();
        var client = Person(factory);
        var runId = await StartAsync(client, "permission");

        await ReadEventsAsync(client, runId, ev => ev["type"]!.GetValue<string>() == "permission.requested");
        var decide = await client.PostAsJsonAsync($"{Base}/runs/{runId}/decide", new { permissionId = "p1", allow = false, message = "not on this branch" });
        Assert.Equal(HttpStatusCode.Accepted, decide.StatusCode);

        var all = await ReadEventsAsync(client, runId, ev => ev["type"]!.GetValue<string>() == "run.completed");
        var decided = all.Single(e => e["type"]!.GetValue<string>() == "permission.decided");
        Assert.False(decided["allow"]!.GetValue<bool>());
        Assert.Equal("operator", decided["decided_by"]!.GetValue<string>());
    }

    [UnixFact]
    public async Task AMessageReachesTheAgentAndCancelEndsTheRun()
    {
        await using var factory = CreateFactory();
        var client = Person(factory);

        var said = await StartAsync(client, "say");
        Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsJsonAsync($"{Base}/runs/{said}/say", new { messageId = "m1", text = "use the staging db" })).StatusCode);
        var events = await ReadEventsAsync(client, said, ev => ev["type"]!.GetValue<string>() == "run.completed");
        Assert.Equal("use the staging db", events.Single(e => e["type"]!.GetValue<string>() == "message.sent")["text"]!.GetValue<string>());

        var cancelled = await StartAsync(client, "cancel");
        await ReadEventsAsync(client, cancelled, ev => ev["type"]!.GetValue<string>() == "run.started");
        Assert.Equal(HttpStatusCode.Accepted, (await client.PostAsync($"{Base}/runs/{cancelled}/cancel", null)).StatusCode);
        Assert.Equal("warning", await StateAsync(client, cancelled, "warning"));

        // An ended run takes no more control lines.
        var late = await client.PostAsync($"{Base}/runs/{cancelled}/cancel", null);
        Assert.Equal(HttpStatusCode.Conflict, late.StatusCode);

        var list = await client.GetFromJsonAsync<JsonArray>($"{Base}/runs");
        Assert.Equal(2, list!.Count);
    }

    [UnixFact]
    public async Task ValidateAndCatalogAskTheKataBinary()
    {
        await using var factory = CreateFactory();
        var client = Person(factory);

        var invalid = await client.PostAsJsonAsync($"{Base}/validate", Spec("", Workdir()));
        Assert.Equal(["task is required"], (await invalid.Content.ReadFromJsonAsync<string[]>())!);
        var valid = await client.PostAsJsonAsync($"{Base}/validate", Spec("ask", Workdir()));
        Assert.Empty((await valid.Content.ReadFromJsonAsync<string[]>())!);

        var catalog = await client.GetFromJsonAsync<JsonArray>($"{Base}/catalog?workdir={Uri.EscapeDataString(Workdir())}");
        Assert.Equal("sample-skill", catalog![0]!["name"]!.GetValue<string>());

        var preview = await client.PostAsJsonAsync($"{Base}/preview", Spec("ask", Workdir()));
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var resolved = await preview.Content.ReadFromJsonAsync<JsonObject>();
        Assert.Equal("sample-skill", resolved!["items"]![0]!["name"]!.GetValue<string>());
        Assert.Empty(Directory.GetFiles(Path.GetTempPath(), "kata-preview-*.json"));
    }

    [Fact]
    public async Task WithoutBinaryPathTheBundledKataPreviewsTheRun()
    {
        // Kata.Workflows ships the real kata binary; a preview needs no claude, so it runs here for real.
        await using var factory = CreateFactory(binaryPath: "");
        var workdir = Workdir();
        var preview = await Person(factory).PostAsJsonAsync($"{Base}/preview", Spec("ask", workdir));

        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var resolved = await preview.Content.ReadFromJsonAsync<JsonObject>();
        Assert.True(resolved!["empty_room"]!.GetValue<bool>());
        Assert.NotNull(resolved["settings"]);
        Assert.Empty(Directory.GetFiles(workdir, ".kata-run-spec.*"));
    }

    [Fact]
    public async Task OnlyAPersonPreviewsARun()
    {
        await using var factory = CreateFactory();
        var agent = factory.CreateClient();
        agent.DefaultRequestHeaders.Add("X-Test-User", "agent-bot");
        var refused = await agent.PostAsJsonAsync($"{Base}/preview", Spec("ask", Workdir()));
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
    }

    [UnixFact]
    public async Task AFinishedRunLeavesNoRunSpecFileBehind()
    {
        await using var factory = CreateFactory();
        var client = Person(factory);
        var workdir = Workdir();

        var started = await client.PostAsJsonAsync($"{Base}/runs", Spec("done", workdir));
        Assert.Equal(HttpStatusCode.Created, started.StatusCode);
        var id = (await started.Content.ReadFromJsonAsync<JsonObject>())!["id"]!.GetValue<string>();

        var deadline = DateTime.UtcNow.AddSeconds(20);
        while (DateTime.UtcNow < deadline)
        {
            var run = await client.GetFromJsonAsync<JsonObject>($"{Base}/runs/{id}");
            if (run!["state"]!.GetValue<string>() is not ("running" or "awaiting") && Directory.GetFiles(workdir, ".kata-run-spec.*").Length == 0) return;
            await Task.Delay(100);
        }

        Assert.Fail("The run-spec file was still in the workdir after the run ended.");
    }

    [Fact]
    public async Task AnAgentCannotStartOrSteerARunAndOnlyTheDesktopWindowIsThePerson()
    {
        await using (var factory = CreateFactory())
        {
            var agent = factory.CreateClient();
            agent.DefaultRequestHeaders.Add("X-Test-User", "agent-bot");
            var refused = await agent.PostAsJsonAsync($"{Base}/runs", Spec("ask", Workdir()));
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await agent.GetAsync($"{Base}/runs")).StatusCode);
        }

        // The host's own local scheme: a local caller without the desktop window's secret is an agent.
        await using (var local = CreateFactory(hostScheme: true))
        {
            var localAgent = local.CreateClient();
            var refused = await localAgent.PostAsJsonAsync($"{Base}/runs", Spec("ask", Workdir()));
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);

            var window = local.CreateClient();
            window.DefaultRequestHeaders.Add(DojoActor.DesktopSecretHeader, DesktopSecret);
            var started = await window.PostAsJsonAsync($"{Base}/runs", Spec("done", Workdir()));
            Assert.Equal(HttpStatusCode.Created, started.StatusCode);
        }
    }

    [Fact]
    public async Task AStartWithAKataBinaryThatCannotStartIsAnErrorNotAHang()
    {
        await using var factory = CreateFactory(binaryPath: Path.Combine(Workdir(), "no-such-kata"));
        var response = await Person(factory).PostAsJsonAsync($"{Base}/runs", Spec("ask", Workdir()));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }

    private sealed class RunTestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-User", out var values))
                return Task.FromResult(AuthenticateResult.NoResult());

            List<Claim> claims = values.ToString() == "agent-bot"
                ? [new("sub", "agent-1"), new("name", "Support Agent"), new("actor_type", "agent")]
                : [new("sub", "user-alex"), new("name", "Alex Rivera")];
            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, "RunTest"));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, "RunTest")));
        }
    }
}
