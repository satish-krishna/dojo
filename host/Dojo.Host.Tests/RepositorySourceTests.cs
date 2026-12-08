using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using Dojo.Host.Knowledge;
using Dojo.Host.Options;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>
/// A <c>repository</c> Knowledge Base source: the host clones a URL (or, on the desktop, reads a folder in place) and
/// reads the repository's context folder as it is. The fixtures build real git repositories with the <c>git</c> command.
/// </summary>
public sealed class RepositorySourceTests : IDisposable
{
    private readonly string _temp = Path.Combine(Path.GetTempPath(), $"dojo-repo-source-{Guid.NewGuid():N}");

    public RepositorySourceTests() => Directory.CreateDirectory(_temp);

    public void Dispose()
    {
        try { Directory.Delete(_temp, recursive: true); } catch { }
    }

    private static string RepoPath(params string[] segments)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "intent", "dojo", "context")))
        {
            dir = dir.Parent;
        }
        Assert.NotNull(dir);
        return Path.Combine([dir!.FullName, .. segments]);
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

    /// <summary>
    /// A repository named <c>greeter</c> of system <c>demo</c> whose context folder is a copy of Dojo's own, renamed:
    /// <c>intent/demo/context/greeter/</c>, dated <paramref name="date"/>.
    /// </summary>
    private string Upstream(string date = "2026-12-07")
    {
        var root = Path.Combine(_temp, "upstream");
        Directory.CreateDirectory(root);
        Git(root, "init", "-q", "-b", "main");
        Git(root, "config", "user.name", "Test");
        Git(root, "config", "user.email", "test@example.com");
        Git(root, "config", "commit.gpgsign", "false");
        File.WriteAllText(Path.Combine(root, "README.md"), "greeter\n");
        WriteContext(root, date);
        Git(root, "add", "-A");
        Git(root, "commit", "-q", "-m", "init");
        return root;
    }

    private static void WriteContext(string root, string date)
    {
        var source = RepoPath("intent", "dojo", "context", "dojo");
        var target = Path.Combine(root, "intent", "demo", "context", "greeter");
        Directory.CreateDirectory(target);
        foreach (var file in Directory.EnumerateFiles(source, "*.md"))
        {
            var text = File.ReadAllText(file);
            if (Path.GetFileName(file) == "overview.md")
            {
                text = text.Replace("system: dojo", "system: demo", StringComparison.Ordinal)
                    .Replace("repository: dojo", "repository: greeter", StringComparison.Ordinal)
                    .Replace("date: 2026-12-07", $"date: {date}", StringComparison.Ordinal);
            }
            File.WriteAllText(Path.Combine(target, Path.GetFileName(file)), text);
        }
    }

    private RepositorySource Source(bool allowLocal) =>
        new(new KnowledgeOptions { RepositoriesPath = Path.Combine(_temp, "repos"), AllowLocalRepositories = allowLocal }, _temp);

    private static KnowledgeDistributionConfig Config(string location, string? branch = null) =>
        new(RepositorySource.Type, location, Channel: branch);

    [Theory]
    [InlineData("https://github.com/acme/greeter", null, null)]
    [InlineData("https://github.com/acme/greeter", "release/2026", null)]
    [InlineData("https://user:secret@github.com/acme/greeter", null, "must not carry credentials")]
    [InlineData("greeter", null, "absolute folder path")]
    [InlineData("https://github.com/acme/greeter", "-upload-pack=x", "not a branch name")]
    [InlineData("https://github.com/acme/greeter", "a..b", "not a branch name")]
    public void A_source_names_a_url_or_folder_and_a_branch(string location, string? branch, string? error)
    {
        var found = RepositorySource.ValidateConfig(location, branch);
        if (error is null) Assert.Null(found);
        else Assert.Contains(error, found);
    }

    [Fact]
    public void A_shared_host_reads_only_https_repositories()
    {
        Assert.Null(Source(allowLocal: false).Refusal(Config("https://github.com/acme/greeter")));
        Assert.NotNull(Source(allowLocal: false).Refusal(Config(_temp)));
        Assert.NotNull(Source(allowLocal: false).Refusal(Config(new Uri(_temp).AbsoluteUri)));
        Assert.Null(Source(allowLocal: true).Refusal(Config(_temp)));
    }

    [Fact]
    public async Task A_url_is_cloned_once_then_fetched_to_its_branch()
    {
        var upstream = Upstream();
        var source = Source(allowLocal: true);
        var config = Config(new Uri(upstream).AbsoluteUri);
        var provider = new RepositoryDistributionProvider(source);

        var before = await provider.CheckLatestAsync("greeter", null, null, config, CancellationToken.None);
        Assert.Equal("update-available", before.Status);

        var (first, error) = await source.SyncAsync("greeter", config, CancellationToken.None);
        Assert.Null(error);
        Assert.Equal("clone", first!.Mode);
        Assert.StartsWith(source.SourceFolder("greeter"), first.Root, StringComparison.Ordinal);
        Assert.NotNull(RepositorySource.FindContextFolder(first.Root, "greeter"));
        Assert.Null(RepositorySource.FindContextFolder(first.Root, "other"));
        Assert.Equal("up-to-date", (await provider.CheckLatestAsync("greeter", null, null, config, CancellationToken.None)).Status);

        WriteContext(upstream, "2026-12-08");
        Git(upstream, "commit", "-q", "-am", "refresh context");
        Assert.Equal("update-available", (await provider.CheckLatestAsync("greeter", null, null, config, CancellationToken.None)).Status);

        var (second, _) = await source.SyncAsync("greeter", config, CancellationToken.None);
        Assert.Equal(first.Root, second!.Root);
        Assert.NotEqual(first.Head, second.Head);
        var overview = File.ReadAllText(Path.Combine(RepositorySource.FindContextFolder(second.Root, "greeter")!, "overview.md"));
        Assert.Contains("date: 2026-12-08", overview, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_folder_is_read_in_place()
    {
        var upstream = Upstream();
        var (checkout, error) = await Source(allowLocal: true).SyncAsync("greeter", Config(upstream), CancellationToken.None);
        Assert.Null(error);
        Assert.Equal("local", checkout!.Mode);
        Assert.Equal(upstream, checkout.Root);
        Assert.NotNull(checkout.Head);
    }

    [Fact]
    public async Task An_unknown_branch_is_reported_not_thrown()
    {
        var upstream = Upstream();
        var config = Config(new Uri(upstream).AbsoluteUri, "no-such-branch");
        var (checkout, error) = await Source(allowLocal: true).SyncAsync("greeter", config, CancellationToken.None);
        Assert.Null(checkout);
        Assert.StartsWith("Could not clone", error, StringComparison.Ordinal);
    }

    private WebApplicationFactory<Program> Host(bool allowLocal) => new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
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
            ["Host:Knowledge:AllowLocalRepositories"] = allowLocal ? "true" : "false",
        }));
    });

    private static KnowledgeRegisterSourceRequest Register(string location) => new(
        SystemId: "greeter",
        Name: "Greeter",
        Owner: "Demo Team",
        Domain: "Demo",
        Summary: "A fictional greeter used by the tests.",
        Distribution: Config(location));

    [Fact]
    public async Task A_registered_repository_is_pulled_into_the_knowledge_base_and_survives_a_restart()
    {
        var upstream = Upstream();
        var url = new Uri(upstream).AbsoluteUri;

        using (var factory = Host(allowLocal: true))
        using (var client = factory.CreateClient())
        {
            var registered = await client.PostAsJsonAsync("/api/modules/knowledge/sources", Register(url));
            Assert.Equal(HttpStatusCode.Created, registered.StatusCode);

            var pull = await client.PostAsync("/api/modules/knowledge/systems/greeter/pull-upstream", null);
            pull.EnsureSuccessStatusCode();
            var result = await pull.Content.ReadFromJsonAsync<KnowledgePullResult>();
            Assert.Equal("2026.12.7", result!.Version);

            var overview = await client.GetFromJsonAsync<KnowledgeOverviewResponse>("/api/modules/knowledge/overview");
            var greeter = Assert.Single(overview!.Systems, s => s.SystemId == "greeter");
            Assert.Equal("2026.12.7", greeter.LatestVersion);
            Assert.True(greeter.CapabilityCount > 0);
            Assert.Equal(RepositorySource.Type, greeter.Distribution?.Type);
        }

        using (var factory = Host(allowLocal: true))
        using (var client = factory.CreateClient())
        {
            var overview = await client.GetFromJsonAsync<KnowledgeOverviewResponse>("/api/modules/knowledge/overview");
            var greeter = Assert.Single(overview!.Systems, s => s.SystemId == "greeter");
            Assert.Equal("2026.12.7", greeter.LatestVersion);
        }
    }

    [Fact]
    public async Task A_repository_without_a_context_folder_says_how_to_build_one()
    {
        var upstream = Upstream();
        Directory.Delete(Path.Combine(upstream, "intent"), recursive: true);
        Git(upstream, "commit", "-q", "-am", "drop the docs");

        using var factory = Host(allowLocal: true);
        using var client = factory.CreateClient();
        (await client.PostAsJsonAsync("/api/modules/knowledge/sources", Register(new Uri(upstream).AbsoluteUri))).EnsureSuccessStatusCode();
        var pull = await client.PostAsync("/api/modules/knowledge/systems/greeter/pull-upstream", null);
        Assert.Equal(HttpStatusCode.BadRequest, pull.StatusCode);
        Assert.Contains("hoshin context skill", await pull.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_shared_host_refuses_a_folder_source()
    {
        var upstream = Upstream();
        using var factory = Host(allowLocal: false);
        using var client = factory.CreateClient();
        var registered = await client.PostAsJsonAsync("/api/modules/knowledge/sources", Register(upstream));
        Assert.Equal(HttpStatusCode.BadRequest, registered.StatusCode);
        Assert.Contains("https://", await registered.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }
}
