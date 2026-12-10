using System.Formats.Tar;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Dojo.Host.Catalog;
using Dojo.Host.Gate;
using Dojo.Host.Identity;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>
/// Pulling the catalog from its upstream: the person trusts the upstream's own review, so a pull copies each difference
/// straight into the catalog and keeps the file's link and hash in the agent's history. A change waiting in the Gate is
/// left for the person.
/// </summary>
public sealed class CatalogUpstreamTests : IDisposable
{
    private const string Secret = "desktop-secret-for-upstream-tests";

    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    private readonly string _dataPath = Path.Combine(Path.GetTempPath(), $"dojo-upstream-engine-{Guid.NewGuid():N}");
    private readonly string _catalogPath = Path.Combine(Path.GetTempPath(), $"dojo-upstream-catalog-{Guid.NewGuid():N}");
    private readonly string _upstreamPath = Path.Combine(Path.GetTempPath(), $"dojo-upstream-source-{Guid.NewGuid():N}");

    public CatalogUpstreamTests()
    {
        var sample = Path.Combine(RepositoryRoot().FullName, "host", "samples", "agent-catalog", "reply-drafter", "agent.json");
        Directory.CreateDirectory(Path.Combine(_catalogPath, "reply-drafter"));
        File.Copy(sample, Path.Combine(_catalogPath, "reply-drafter", "agent.json"));
    }

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        foreach (var path in new[] { _dataPath, _catalogPath, _upstreamPath })
        {
            if (Directory.Exists(path))
            {
                Directory.Delete(path, recursive: true);
            }
        }
    }

    private static DirectoryInfo RepositoryRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "shell", "deployments")))
        {
            dir = dir.Parent;
        }
        return dir!;
    }

    private WebApplicationFactory<Program> CreateFactory() =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            var root = RepositoryRoot().FullName;
            var deployment = Path.Combine(root, "shell", "deployments", "dojo");
            builder.UseEnvironment("Testing");
            builder.UseSetting("Host:DeploymentPath", deployment);
            builder.UseSetting("Host:DeploymentsRootPath", Path.GetDirectoryName(deployment));
            builder.UseSetting("Host:Shokunin:Mode", "Embedded");
            builder.UseSetting("Host:Shokunin:DataPath", _dataPath);
            builder.UseSetting("Host:Auth:DesktopSecret", Secret);
            builder.UseSetting("Host:Gate:PolicyPath", Path.Combine(root, "host", "samples", "gate-policy.sample.json"));
            builder.UseSetting("Host:Gate:EffectRetryInterval", "00:00:00.100");
            builder.UseSetting("Host:Gate:EffectMaxRetries", "0");
            builder.UseSetting("Host:AgentCatalog:Path", _catalogPath);
        });

    private static (HttpClient Agent, HttpClient Person) Clients(WebApplicationFactory<Program> factory)
    {
        var agent = factory.CreateClient();
        var person = factory.CreateClient();
        person.DefaultRequestHeaders.Add(DojoActor.DesktopSecretHeader, Secret);
        return (agent, person);
    }

    private static CatalogEntry Entry(string id, string version, string name = "Triage helper") =>
        new(1, id, name, version, "Sorts new requests by urgency.", null, new CatalogOwner("Support desk owner", null),
            [new CatalogSkill("triage", "example-repo/skills/triage", $"v{version}", null)],
            [new CatalogMcpServer("tickets", "stdio", "npm:@example/tickets-mcp", "2.1.0", null, ["list_tickets"], null)],
            null,
            ["support"]);

    private void WriteUpstream(string folder, string id, object value)
    {
        var dir = Path.Combine(_upstreamPath, "catalog", folder);
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, id + ".json"), JsonSerializer.Serialize(value, Web));
    }

    private void WriteUpstreamSubfolder(string id, object value, bool retired = false)
    {
        var dir = retired
            ? Path.Combine(_upstreamPath, "catalog", "retired", id)
            : Path.Combine(_upstreamPath, "catalog", id);
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "agent.json"), JsonSerializer.Serialize(value, Web));
    }

    private static readonly GateEvidence[] UpstreamEvidence =
    [
        new("evals", "Triage evals, 48 of 50 passed", "https://example.com/evals/triage", "sha256:evals", null),
        new("owner-signoff", "Owner sign-off", null, "sha256:signoff", null),
    ];

    private sealed record UpstreamView(CatalogUpstreamConfig? Config);

    [Fact]
    public async Task APullCopiesEachDifferenceIntoTheCatalogAndKeepsItInTheAgentsHistory()
    {
        await using var factory = CreateFactory();
        var (agent, person) = Clients(factory);

        // Upstream: a new agent in subfolder layout with its evidence, a newer reply drafter in legacy layout, and a broken file.
        WriteUpstreamSubfolder("triage-helper", Entry("triage-helper", "1.0.0"));
        WriteUpstream("evidence", "triage-helper", UpstreamEvidence);
        var drafter = CatalogEntryRules.Parse(await File.ReadAllTextAsync(Path.Combine(_catalogPath, "reply-drafter", "agent.json")))!;
        WriteUpstream("entries", "reply-drafter", drafter with { Version = "1.1.0" });
        WriteUpstream("entries", "broken", new { id = "broken" });

        // No upstream yet: a check says so, a pull is refused.
        var empty = await (await agent.PostAsync("/api/catalog/upstream/check", null)).Content.ReadFromJsonAsync<CatalogUpstreamCheck>();
        Assert.Null(empty!.Config);
        Assert.Equal(HttpStatusCode.Conflict, (await agent.PostAsync("/api/catalog/upstream/pull", null)).StatusCode);

        // Only the person chooses the upstream, and a bad one is refused.
        var config = new CatalogUpstreamConfig("folder", _upstreamPath, null, null, "catalog", null);
        Assert.Equal(HttpStatusCode.Forbidden, (await agent.PutAsJsonAsync("/api/catalog/upstream", config)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await person.PutAsJsonAsync("/api/catalog/upstream", config with { Directory = "../elsewhere" })).StatusCode);
        (await person.PutAsJsonAsync("/api/catalog/upstream", config)).EnsureSuccessStatusCode();
        Assert.Equal("catalog", (await agent.GetFromJsonAsync<UpstreamView>("/api/catalog/upstream"))!.Config!.Directory);

        var check = await (await agent.PostAsync("/api/catalog/upstream/check", null)).Content.ReadFromJsonAsync<CatalogUpstreamCheck>();
        Assert.StartsWith("folder:", check!.Source);
        Assert.StartsWith("content:", check.Revision);
        Assert.Equal(
            new (string, string, string?, string?)[] { ("reply-drafter", "update", "1.0.0", "1.1.0"), ("triage-helper", "admit", null, "1.0.0") },
            check.Changes.Select(c => (c.Id, c.Action, c.LocalVersion, c.UpstreamVersion)).ToArray());
        Assert.Contains(check.Problems, p => p.StartsWith("entries/broken.json", StringComparison.Ordinal));
        Assert.False(File.Exists(Path.Combine(_catalogPath, "triage-helper", "agent.json")));

        // The pull writes both changes into the catalog (one subfolder per agent), with no Gate item.
        var pullResponse = await agent.PostAsync("/api/catalog/upstream/pull", null);
        Assert.True(pullResponse.IsSuccessStatusCode, await pullResponse.Content.ReadAsStringAsync());
        var pull = (await pullResponse.Content.ReadFromJsonAsync<CatalogUpstreamPullResult>())!;
        Assert.Equal(new[] { "reply-drafter", "triage-helper" }, pull.Applied.Select(p => p.Id).ToArray());
        Assert.Empty(pull.Skipped);
        Assert.Equal("1.0.0", CatalogEntryRules.Parse(await File.ReadAllTextAsync(Path.Combine(_catalogPath, "triage-helper", "agent.json")))!.Version);
        Assert.Equal("1.1.0", CatalogEntryRules.Parse(await File.ReadAllTextAsync(Path.Combine(_catalogPath, "reply-drafter", "agent.json")))!.Version);
        Assert.Empty((await agent.GetFromJsonAsync<GateSubmissionRecord[]>("/api/gate/submissions?parentId=dojo-catalog-triage-helper"))!);

        // The agent's history keeps where it came from: the file's sha256, the revision and the upstream's evidence.
        var helper = (await agent.GetFromJsonAsync<CatalogEntryView>("/api/catalog/entries/triage-helper"))!;
        Assert.Equal(CatalogAdmissionService.Admitted, helper.Status);
        var record = Assert.Single(helper.Pulls!);
        Assert.Equal(("admit", "1.0.0", pull.Revision), (record.Action, record.Version, record.Revision));
        Assert.Equal(GateEvidenceHash(Path.Combine(_upstreamPath, "catalog", "triage-helper", "agent.json")), record.Hash);
        Assert.Contains(record.Evidence!, e => e.Kind == "evals");

        // Pulling again changes nothing.
        var again = await (await agent.PostAsync("/api/catalog/upstream/check", null)).Content.ReadFromJsonAsync<CatalogUpstreamCheck>();
        Assert.Empty(again!.Changes);

        // A change waiting in the Gate is the person's to decide, so the upstream leaves that agent alone.
        var local = drafter with { Version = "1.1.1" };
        (await agent.PostAsJsonAsync("/api/catalog/entries/reply-drafter/proposals", new CatalogProposalRequest("update", local, "Local fix."))).EnsureSuccessStatusCode();

        // The upstream retires the helper and moves the drafter on.
        Directory.Delete(Path.Combine(_upstreamPath, "catalog", "triage-helper"), recursive: true);
        WriteUpstreamSubfolder("triage-helper", Entry("triage-helper", "1.0.0"), retired: true);
        WriteUpstream("entries", "reply-drafter", drafter with { Version = "1.2.0" });
        var second = (await (await agent.PostAsync("/api/catalog/upstream/pull", null)).Content.ReadFromJsonAsync<CatalogUpstreamPullResult>())!;
        Assert.Equal(("triage-helper", "retire"), (Assert.Single(second.Applied).Id, second.Applied[0].Action));
        var waits = Assert.Single(second.Skipped);
        Assert.Equal("reply-drafter", waits.Id);
        Assert.Contains("waits on a change in the Gate", waits.Blocked);

        Assert.True(File.Exists(Path.Combine(_catalogPath, "retired", "triage-helper", "agent.json")));
        Assert.False(File.Exists(Path.Combine(_catalogPath, "triage-helper", "agent.json")));
        Assert.Equal("1.1.0", CatalogEntryRules.Parse(await File.ReadAllTextAsync(Path.Combine(_catalogPath, "reply-drafter", "agent.json")))!.Version);
        var retired = (await agent.GetFromJsonAsync<CatalogEntryView>("/api/catalog/entries/triage-helper"))!;
        Assert.Equal(CatalogAdmissionService.Retired, retired.Status);
        Assert.Equal(new[] { "admit", "retire" }, retired.Pulls!.Select(p => p.Action).ToArray());

        // The upstream brings it back: a retired agent is admitted again by the next pull.
        Directory.Delete(Path.Combine(_upstreamPath, "catalog", "retired", "triage-helper"), recursive: true);
        WriteUpstreamSubfolder("triage-helper", Entry("triage-helper", "1.1.0"));
        var third = (await (await agent.PostAsync("/api/catalog/upstream/pull", null)).Content.ReadFromJsonAsync<CatalogUpstreamPullResult>())!;
        Assert.Contains(third.Applied, a => a.Id == "triage-helper" && a.Action == "admit");
        Assert.Equal(CatalogAdmissionService.Admitted, (await agent.GetFromJsonAsync<CatalogEntryView>("/api/catalog/entries/triage-helper"))!.Status);
    }

    [Fact]
    public async Task TheGitHubReaderReadsTheCatalogFolderOfTheResolvedCommit()
    {
        const string Sha = "0123456789abcdef0123456789abcdef01234567";
        var archive = TarGz(new Dictionary<string, string>
        {
            ["acme-catalog-0123456/README.md"] = "# not part of the catalog",
            ["acme-catalog-0123456/catalog/triage-helper/agent.json"] = JsonSerializer.Serialize(Entry("triage-helper", "1.0.0"), Web),
            ["acme-catalog-0123456/catalog/triage-helper/evidence.json"] = JsonSerializer.Serialize(UpstreamEvidence, Web),
            ["acme-catalog-0123456/other/entries/ignored.json"] = JsonSerializer.Serialize(Entry("ignored", "1.0.0"), Web),
        });
        var requests = new List<HttpRequestMessage>();
        var handler = new FakeHandler(request =>
        {
            requests.Add(request);
            var path = request.RequestUri!.AbsolutePath;
            return path == "/repos/acme/catalog/commits/release"
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(Sha + "\n") }
                : path == $"/repos/acme/catalog/tarball/{Sha}"
                    ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(archive) }
                    : new HttpResponseMessage(HttpStatusCode.NotFound);
        });
        Environment.SetEnvironmentVariable("DOJO_TEST_CATALOG_TOKEN", "token-value");
        try
        {
            var reader = new CatalogUpstreamReader(new FakeFactory(handler));
            var snapshot = await reader.ReadAsync(
                new CatalogUpstreamConfig("github", null, "acme/catalog", "release", "catalog", "DOJO_TEST_CATALOG_TOKEN"),
                CancellationToken.None);

            Assert.Equal(Sha, snapshot.Revision);
            Assert.Equal("github:acme/catalog@release/catalog", snapshot.Source);
            var file = Assert.Single(snapshot.Files);
            Assert.Equal("triage-helper", file.Id);
            Assert.Equal($"https://github.com/acme/catalog/blob/{Sha}/catalog/triage-helper/agent.json", file.Uri);
            Assert.Equal(2, file.Evidence.Count);
            Assert.Empty(snapshot.Problems);
            Assert.All(requests, r => Assert.Equal("Bearer token-value", r.Headers.Authorization?.ToString()));
        }
        finally
        {
            Environment.SetEnvironmentVariable("DOJO_TEST_CATALOG_TOKEN", null);
        }

        var missing = new CatalogUpstreamReader(new FakeFactory(new FakeHandler(_ => new HttpResponseMessage(HttpStatusCode.NotFound))));
        var error = await Assert.ThrowsAsync<CatalogUpstreamException>(() =>
            missing.ReadAsync(new CatalogUpstreamConfig("github", null, "acme/catalog", null, null, null), CancellationToken.None));
        Assert.Contains("acme/catalog@main", error.Message);
    }

    [Theory]
    [InlineData("folder", null, null, null, "A folder upstream needs a path.")]
    [InlineData("github", null, "not a repo", null, "A github upstream needs repository as owner/name.")]
    [InlineData("github", null, "acme/catalog", "../main", "ref is a branch, tag or commit name.")]
    [InlineData("svn", "/x", null, null, "type must be 'folder' or 'github'.")]
    public void ABadUpstreamIsRefusedWithAReason(string type, string? path, string? repository, string? gitRef, string expected) =>
        Assert.Equal(expected, CatalogUpstreamReader.Validate(new CatalogUpstreamConfig(type, path, repository, gitRef, null, null)));

    private static string GateEvidenceHash(string path) =>
        $"sha256:{Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(path)))}";

    private static async Task WaitFor(Func<bool> condition)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(30);
        while (!condition())
        {
            if (DateTime.UtcNow > deadline)
            {
                throw new TimeoutException("The condition did not hold in time.");
            }

            await Task.Delay(100);
        }
    }

    private static byte[] TarGz(IReadOnlyDictionary<string, string> files)
    {
        using var output = new MemoryStream();
        using (var gzip = new GZipStream(output, CompressionLevel.Fastest, leaveOpen: true))
        using (var tar = new TarWriter(gzip, TarEntryFormat.Pax, leaveOpen: true))
        {
            foreach (var (name, text) in files)
            {
                var entry = new PaxTarEntry(TarEntryType.RegularFile, name) { DataStream = new MemoryStream(Encoding.UTF8.GetBytes(text)) };
                tar.WriteEntry(entry);
            }
        }

        return output.ToArray();
    }

    private sealed class FakeHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(respond(request));
    }

    private sealed class FakeFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }
}
