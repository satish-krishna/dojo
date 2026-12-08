using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json.Nodes;
using Dojo.Host.Knowledge;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>
/// The hoshin changes of a repository source: the host runs <c>kata changes</c> (a fake here, <c>fixtures/fake-kata.sh</c>)
/// in the source's work clone, picked by system so a caller never names a path, and only a person edits or composes runs.
/// </summary>
public sealed class RepositoryChangesTests : IDisposable
{
    private readonly string _temp = Path.Combine(Path.GetTempPath(), $"dojo-repo-changes-{Guid.NewGuid():N}");

    public RepositoryChangesTests() => Directory.CreateDirectory(_temp);

    public void Dispose()
    {
        try { Directory.Delete(_temp, recursive: true); } catch { }
    }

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

    private static void Git(string dir, params string[] args)
    {
        var psi = new ProcessStartInfo("git") { WorkingDirectory = dir, RedirectStandardError = true, RedirectStandardOutput = true };
        foreach (var arg in args) psi.ArgumentList.Add(arg);
        using var p = Process.Start(psi)!;
        p.StandardOutput.ReadToEnd();
        var err = p.StandardError.ReadToEnd();
        p.WaitForExit();
        Assert.True(p.ExitCode == 0, $"git {string.Join(' ', args)}: {err}");
    }

    private string Upstream()
    {
        var root = Path.Combine(_temp, "upstream");
        Directory.CreateDirectory(root);
        Git(root, "init", "-q", "-b", "main");
        Git(root, "config", "user.name", "Test");
        Git(root, "config", "user.email", "test@example.com");
        Git(root, "config", "commit.gpgsign", "false");
        File.WriteAllText(Path.Combine(root, "README.md"), "greeter\n");
        Git(root, "add", "-A");
        Git(root, "commit", "-q", "-m", "init");
        return root;
    }

    private WebApplicationFactory<Program> Host() => new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
    {
        b.UseEnvironment("Testing");
        b.UseSetting("Host:Shokunin:DataPath", Path.Combine(_temp, "shokunin"));
        b.ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Host:DeploymentPath"] = RepoPath("shell", "deployments", "dojo"),
            ["Host:DeploymentsRootPath"] = RepoPath("shell", "deployments"),
            ["Host:Knowledge:CatalogPath"] = "",
            ["Host:Knowledge:SampleFixturesPath"] = "",
            ["Host:Knowledge:TemplatesRootPath"] = RepoPath("knowledge"),
            ["Host:Knowledge:RegistryPath"] = Path.Combine(_temp, "registry.json"),
            ["Host:Knowledge:CachePath"] = Path.Combine(_temp, "cache"),
            ["Host:Knowledge:RepositoriesPath"] = Path.Combine(_temp, "repos"),
            ["Host:Knowledge:AllowLocalRepositories"] = "true",
            ["Kata:BinaryPath"] = FakeKata(),
        }));
        b.ConfigureServices(services =>
            services.AddAuthentication("ChangesTest")
                .AddScheme<AuthenticationSchemeOptions, ChangesTestAuthHandler>("ChangesTest", _ => { }));
    });

    private static HttpClient Person(WebApplicationFactory<Program> factory)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-User", "alex");
        return client;
    }

    private async Task<string> RegisterAsync(HttpClient client)
    {
        var registered = await client.PostAsJsonAsync("/api/modules/knowledge/sources", new KnowledgeRegisterSourceRequest(
            SystemId: "greeter",
            Name: "Greeter",
            Owner: "Demo Team",
            Domain: "Demo",
            Summary: "A fictional greeter used by the tests.",
            Distribution: new KnowledgeDistributionConfig(RepositorySource.Type, new Uri(Upstream()).AbsoluteUri)));
        Assert.Equal(HttpStatusCode.Created, registered.StatusCode);
        return Path.Combine(_temp, "repos", "greeter", "work");
    }

    [UnixFact]
    public async Task The_changes_are_read_and_edited_in_the_work_clone()
    {
        using var factory = Host();
        using var client = Person(factory);
        var work = await RegisterAsync(client);

        var repo = await client.GetFromJsonAsync<JsonObject>("/api/modules/knowledge/systems/greeter/changes/repo");
        Assert.Equal(work, repo!["root"]!.GetValue<string>());
        Assert.True(Directory.Exists(Path.Combine(work, ".git")));

        var shown = await client.GetFromJsonAsync<JsonObject>("/api/modules/knowledge/systems/greeter/changes/demo/greet-by-name");
        Assert.Equal("greet-by-name", shown!["change"]!.GetValue<string>());

        var context = await client.GetFromJsonAsync<JsonArray>("/api/modules/knowledge/systems/greeter/changes/context");
        Assert.Equal(work, context![0]!["root"]!.GetValue<string>());

        var diff = await client.GetFromJsonAsync<JsonObject>("/api/modules/knowledge/systems/greeter/changes/demo/greet-by-name/diff");
        Assert.Equal(work, diff!["root"]!.GetValue<string>());
        Assert.Equal("greet-by-name", diff["change"]!.GetValue<string>());

        var set = await client.PostAsJsonAsync("/api/modules/knowledge/systems/greeter/changes/demo/greet-by-name/set", new { action = "acceptPlan" });
        set.EnsureSuccessStatusCode();
        Assert.Equal("accept-plan", (await set.Content.ReadFromJsonAsync<JsonObject>())!["edit"]!.GetValue<string>());

        var notOffered = await client.PostAsJsonAsync("/api/modules/knowledge/systems/greeter/changes/demo/greet-by-name/set", new { action = "rejectPlan" });
        Assert.Equal(HttpStatusCode.Conflict, notOffered.StatusCode);

        var notAnEdit = await client.PostAsJsonAsync("/api/modules/knowledge/systems/greeter/changes/demo/greet-by-name/set", new { action = "build" });
        Assert.Equal(HttpStatusCode.BadRequest, notAnEdit.StatusCode);

        var spec = await client.PostAsJsonAsync("/api/modules/knowledge/systems/greeter/changes/runspec",
            new { request = new { kind = "newChange", system = "demo", description = "Greet visitors by name" } });
        spec.EnsureSuccessStatusCode();
        Assert.Equal(work, (await spec.Content.ReadFromJsonAsync<JsonObject>())!["workdir"]!.GetValue<string>());
    }

    [UnixFact]
    public async Task Only_a_person_edits_or_composes_a_run_and_a_non_repository_system_has_no_changes()
    {
        using var factory = Host();
        using var person = Person(factory);
        await RegisterAsync(person);

        using var agent = factory.CreateClient();
        agent.DefaultRequestHeaders.Add("X-Test-User", "agent-bot");
        var set = await agent.PostAsJsonAsync("/api/modules/knowledge/systems/greeter/changes/demo/greet-by-name/set", new { action = "acceptIntent" });
        Assert.Equal(HttpStatusCode.Forbidden, set.StatusCode);
        var spec = await agent.PostAsJsonAsync("/api/modules/knowledge/systems/greeter/changes/runspec", new { request = new { kind = "context", system = "demo" } });
        Assert.Equal(HttpStatusCode.Forbidden, spec.StatusCode);

        var unknown = await person.GetAsync("/api/modules/knowledge/systems/no-such-system/changes/repo");
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
    }

    private sealed class ChangesTestAuthHandler(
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
            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, "ChangesTest"));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, "ChangesTest")));
        }
    }
}
