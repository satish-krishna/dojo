using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json.Nodes;
using Dojo.Host.Changes;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>
/// Hoshin SDLC changes over user-cloned repositories under <c>&lt;Host:DataPath&gt;/repos/&lt;repo-id&gt;/</c>:
/// the person clones a Git URL into <c>repos/</c>, then the host runs <c>kata changes</c> (a fake here,
/// <c>fixtures/fake-kata.sh</c>) inside that clone.
/// </summary>
public sealed class RepositoryChangesTests : IDisposable
{
    private readonly string _temp = Path.Combine(Path.GetTempPath(), $"dojo-repo-changes-{Guid.NewGuid():N}");

    public RepositoryChangesTests() => Directory.CreateDirectory(_temp);

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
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

    private string Upstream(string name = "greeter")
    {
        var root = Path.Combine(_temp, "upstream", name);
        Directory.CreateDirectory(root);
        Git(root, "init", "-q", "-b", "main");
        Git(root, "config", "user.name", "Test");
        Git(root, "config", "user.email", "test@example.com");
        Git(root, "config", "commit.gpgsign", "false");
        File.WriteAllText(Path.Combine(root, "README.md"), $"{name}\n");
        Git(root, "add", "-A");
        Git(root, "commit", "-q", "-m", "init");
        return root;
    }

    private WebApplicationFactory<Program> Host(bool allowLocalUrls = true) => new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
    {
        b.UseEnvironment("Testing");
        b.UseSetting("Host:DataPath", Path.Combine(_temp, "dojo-data"));
        b.ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Host:DeploymentPath"] = RepoPath("shell", "deployments", "dojo"),
            ["Host:DeploymentsRootPath"] = RepoPath("shell", "deployments"),
            ["Host:Knowledge:CatalogPath"] = "",
            ["Host:Knowledge:SampleFixturesPath"] = "",
            ["Host:Knowledge:TemplatesRootPath"] = RepoPath("knowledge"),
            ["Host:Repos:AllowLocalUrls"] = allowLocalUrls ? "true" : "false",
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

    [UnixFact]
    public async Task Clones_a_user_repo_into_data_repos_and_runs_hoshin_changes_inside_it()
    {
        using var factory = Host();
        using var client = Person(factory);
        var upstream = Upstream("greeter");
        var upstreamUrl = new Uri(upstream).AbsoluteUri;

        // Before cloning, repos list is empty.
        var empty = await client.GetFromJsonAsync<List<ClonedRepository>>("/api/modules/changes/repos");
        Assert.Empty(empty!);

        // Clone the user-supplied repo URL into <DataPath>/repos/greeter/.
        var clonedResp = await client.PostAsJsonAsync("/api/modules/changes/repos/clone", new CloneRepositoryRequest(upstreamUrl));
        Assert.Equal(HttpStatusCode.Created, clonedResp.StatusCode);
        var cloned = (await clonedResp.Content.ReadFromJsonAsync<ClonedRepository>())!;
        var expectedPath = Path.Combine(_temp, "dojo-data", "repos", "greeter");
        Assert.Equal("greeter", cloned.Id);
        Assert.Equal(expectedPath, cloned.Path);
        Assert.Equal("main", cloned.Branch);
        Assert.True(Directory.Exists(Path.Combine(expectedPath, ".git")));

        // Duplicate clone into the same folder returns 409 Conflict.
        var duplicate = await client.PostAsJsonAsync("/api/modules/changes/repos/clone", new CloneRepositoryRequest(upstreamUrl));
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);

        // Listing repos returns the cloned repo.
        var listed = await client.GetFromJsonAsync<List<ClonedRepository>>("/api/modules/changes/repos");
        Assert.Single(listed!, r => r.Id == "greeter" && r.Path == expectedPath);

        // Unified Host:DataPath also derives workflows/shokunin.db and catalog/.
        var wfStatus = await client.GetFromJsonAsync<JsonObject>("/api/workflows/status");
        Assert.Equal(Path.Combine(_temp, "dojo-data", "workflows"), wfStatus!["dataPath"]!.GetValue<string>());
        Assert.True(File.Exists(Path.Combine(_temp, "dojo-data", "workflows", "shokunin.db")));
        var catalogStatus = await client.GetFromJsonAsync<JsonObject>("/api/catalog/entries");
        Assert.True(catalogStatus!["available"]!.GetValue<bool>());

        // Kata changes verbs execute inside <DataPath>/repos/greeter/.
        var repo = await client.GetFromJsonAsync<JsonObject>("/api/modules/changes/repos/greeter/repo");
        Assert.Equal(expectedPath, repo!["root"]!.GetValue<string>());

        var shown = await client.GetFromJsonAsync<JsonObject>("/api/modules/changes/repos/greeter/demo/greet-by-name");
        Assert.Equal("greet-by-name", shown!["change"]!.GetValue<string>());

        var context = await client.GetFromJsonAsync<JsonArray>("/api/modules/changes/repos/greeter/context");
        Assert.Equal(expectedPath, context![0]!["root"]!.GetValue<string>());

        var diff = await client.GetFromJsonAsync<JsonObject>("/api/modules/changes/repos/greeter/demo/greet-by-name/diff");
        Assert.Equal(expectedPath, diff!["root"]!.GetValue<string>());
        Assert.Equal("greet-by-name", diff["change"]!.GetValue<string>());

        var set = await client.PostAsJsonAsync("/api/modules/changes/repos/greeter/demo/greet-by-name/set", new { action = "acceptPlan" });
        set.EnsureSuccessStatusCode();
        Assert.Equal("accept-plan", (await set.Content.ReadFromJsonAsync<JsonObject>())!["edit"]!.GetValue<string>());

        var notOffered = await client.PostAsJsonAsync("/api/modules/changes/repos/greeter/demo/greet-by-name/set", new { action = "rejectPlan" });
        Assert.Equal(HttpStatusCode.Conflict, notOffered.StatusCode);

        var notAnEdit = await client.PostAsJsonAsync("/api/modules/changes/repos/greeter/demo/greet-by-name/set", new { action = "build" });
        Assert.Equal(HttpStatusCode.BadRequest, notAnEdit.StatusCode);

        var deleted = await client.DeleteAsync("/api/modules/changes/repos/greeter/demo/greet-by-name");
        deleted.EnsureSuccessStatusCode();
        Assert.Equal("demo/greet-by-name", (await deleted.Content.ReadFromJsonAsync<JsonObject>())!["deleted"]!.GetValue<string>());

        var spec = await client.PostAsJsonAsync("/api/modules/changes/repos/greeter/runspec",
            new { request = new { kind = "newChange", system = "demo", description = "Greet visitors by name" } });
        spec.EnsureSuccessStatusCode();
        Assert.Equal(expectedPath, (await spec.Content.ReadFromJsonAsync<JsonObject>())!["workdir"]!.GetValue<string>());
    }

    [UnixFact]
    public async Task Only_a_person_clones_edits_deletes_or_composes_runs_and_embedded_credentials_are_refused()
    {
        using var factory = Host(allowLocalUrls: true);
        using var person = Person(factory);
        var upstreamUrl = new Uri(Upstream("greeter")).AbsoluteUri;

        using var agent = factory.CreateClient();
        agent.DefaultRequestHeaders.Add("X-Test-User", "agent-bot");

        var agentClone = await agent.PostAsJsonAsync("/api/modules/changes/repos/clone", new CloneRepositoryRequest(upstreamUrl));
        Assert.Equal(HttpStatusCode.Forbidden, agentClone.StatusCode);

        (await person.PostAsJsonAsync("/api/modules/changes/repos/clone", new CloneRepositoryRequest(upstreamUrl))).EnsureSuccessStatusCode();

        var set = await agent.PostAsJsonAsync("/api/modules/changes/repos/greeter/demo/greet-by-name/set", new { action = "acceptIntent" });
        Assert.Equal(HttpStatusCode.Forbidden, set.StatusCode);

        var del = await agent.DeleteAsync("/api/modules/changes/repos/greeter/demo/greet-by-name");
        Assert.Equal(HttpStatusCode.Forbidden, del.StatusCode);

        var spec = await agent.PostAsJsonAsync("/api/modules/changes/repos/greeter/runspec", new { request = new { kind = "context", system = "demo" } });
        Assert.Equal(HttpStatusCode.Forbidden, spec.StatusCode);

        var badCreds = await person.PostAsJsonAsync("/api/modules/changes/repos/clone",
            new CloneRepositoryRequest("https://user:secret@github.com/acme/greeter.git"));
        Assert.Equal(HttpStatusCode.BadRequest, badCreds.StatusCode);

        var unknown = await person.GetAsync("/api/modules/changes/repos/no-such-repo/repo");
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
    }

    [UnixFact]
    public async Task Shared_host_refuses_file_urls_when_local_urls_are_disabled()
    {
        using var factory = Host(allowLocalUrls: false);
        using var person = Person(factory);
        var upstreamUrl = new Uri(Upstream("greeter")).AbsoluteUri;

        var refused = await person.PostAsJsonAsync("/api/modules/changes/repos/clone", new CloneRepositoryRequest(upstreamUrl));
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
    }

    [UnixFact]
    public async Task Optional_jira_settings_tickets_and_moves_persist_outside_repos_and_enforce_person_only_writes()
    {
        using var factory = Host(allowLocalUrls: true);
        using var person = Person(factory);
        using var agent = factory.CreateClient();
        agent.DefaultRequestHeaders.Add("X-Test-User", "agent-bot");

        var upstreamUrl = new Uri(Upstream("greeter")).AbsoluteUri;
        (await person.PostAsJsonAsync("/api/modules/changes/repos/clone", new CloneRepositoryRequest(upstreamUrl))).EnsureSuccessStatusCode();

        // Off by default; settings live under <Host:DataPath>/repos/jira-settings.json once saved.
        var initial = await person.GetFromJsonAsync<JiraSettingsDto>("/api/modules/changes/jira/settings");
        Assert.False(initial!.Enabled);
        Assert.Null(initial.Email);

        // Agent identities cannot mutate Jira settings, tokens, sites, or move tickets.
        Assert.Equal(HttpStatusCode.Forbidden,
            (await agent.PutAsJsonAsync("/api/modules/changes/jira/settings", new JiraSettingsDto(true, "bot@example.com"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await agent.PostAsJsonAsync("/api/modules/changes/jira/token", new SaveJiraTokenRequest("https://acme.atlassian.net", "tok"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await agent.PutAsJsonAsync("/api/modules/changes/repos/greeter/jira/demo/site", new SaveJiraSiteRequest("https://acme.atlassian.net", "SHOP"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await agent.PostAsJsonAsync("/api/modules/changes/repos/greeter/jira/demo/tickets/SHOP-7/move", new MoveJiraTicketRequest("21"))).StatusCode);

        // Enable Jira with an Atlassian Cloud email (never stores any token).
        var savedResp = await person.PutAsJsonAsync("/api/modules/changes/jira/settings", new JiraSettingsDto(true, "  alex@example.com  "));
        savedResp.EnsureSuccessStatusCode();
        var saved = (await savedResp.Content.ReadFromJsonAsync<JiraSettingsDto>())!;
        Assert.True(saved.Enabled);
        Assert.Equal("alex@example.com", saved.Email);

        var settingsFile = Path.Combine(_temp, "dojo-data", "repos", JiraSettingsService.FileName);
        Assert.True(File.Exists(settingsFile));
        Assert.DoesNotContain("secret-jira-token", await File.ReadAllTextAsync(settingsFile));

        // Token goes over stdin to `kata changes ticket login`.
        var loginResp = await person.PostAsJsonAsync("/api/modules/changes/jira/token",
            new SaveJiraTokenRequest("https://acme.atlassian.net", "secret-jira-token"));
        loginResp.EnsureSuccessStatusCode();
        var loginJson = (await loginResp.Content.ReadFromJsonAsync<JsonObject>())!;
        Assert.Equal("https://acme.atlassian.net", loginJson["host"]!.GetValue<string>());
        Assert.True(loginJson["saved"]!.GetValue<bool>());
        Assert.Equal("secret-jira-token".Length, loginJson["tokenLength"]!.GetValue<int>());
        Assert.DoesNotContain("secret-jira-token", await File.ReadAllTextAsync(settingsFile));

        // Status, site, whoami, ticket lookup, transitions, move, and runspec all receive KATA_JIRA_ENABLED/EMAIL.
        var status = await person.GetFromJsonAsync<JsonObject>("/api/modules/changes/repos/greeter/jira/status");
        Assert.True(status!["enabled"]!.GetValue<bool>());

        var siteResp = await person.PutAsJsonAsync("/api/modules/changes/repos/greeter/jira/demo/site",
            new SaveJiraSiteRequest("https://acme.atlassian.net", "SHOP"));
        siteResp.EnsureSuccessStatusCode();
        var siteStatus = (await siteResp.Content.ReadFromJsonAsync<JsonObject>())!;
        Assert.Equal("SHOP", siteStatus["systems"]![0]!["project"]!.GetValue<string>());

        var whoami = await person.GetFromJsonAsync<string>("/api/modules/changes/repos/greeter/jira/demo/whoami");
        Assert.Equal("Alex Rivera (alex@example.com)", whoami);

        var ticket = await person.GetFromJsonAsync<JsonObject>("/api/modules/changes/repos/greeter/jira/demo/tickets/SHOP-7");
        Assert.Equal("SHOP-7", ticket!["key"]!.GetValue<string>());
        Assert.Equal("1", ticket["jiraEnabled"]!.GetValue<string>());
        Assert.Equal("alex@example.com", ticket["jiraEmail"]!.GetValue<string>());

        var transitions = await person.GetFromJsonAsync<JsonArray>("/api/modules/changes/repos/greeter/jira/demo/tickets/SHOP-7/transitions");
        Assert.Equal(2, transitions!.Count);

        var moveResp = await person.PostAsJsonAsync("/api/modules/changes/repos/greeter/jira/demo/tickets/SHOP-7/move",
            new MoveJiraTicketRequest("21"));
        moveResp.EnsureSuccessStatusCode();
        var moved = (await moveResp.Content.ReadFromJsonAsync<JsonObject>())!;
        Assert.Equal("In Progress", moved["status"]!.GetValue<string>());
        Assert.Equal("21", moved["movedBy"]!.GetValue<string>());

        var specResp = await person.PostAsJsonAsync("/api/modules/changes/repos/greeter/runspec",
            new { request = new { kind = "newChange", system = "demo", description = "Implement ticket", ticket = "SHOP-7" } });
        specResp.EnsureSuccessStatusCode();
        var spec = (await specResp.Content.ReadFromJsonAsync<JsonObject>())!;
        Assert.Equal("1", spec["jiraEnabled"]!.GetValue<string>());
        Assert.Equal("alex@example.com", spec["jiraEmail"]!.GetValue<string>());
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
