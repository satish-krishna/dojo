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
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>
/// Pulling the catalog from its upstream: a pull files one ordinary proposal per difference and never writes the
/// catalog itself, so every change still waits for the person in the Gate.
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
        var sample = Path.Combine(RepositoryRoot().FullName, "host", "samples", "agent-catalog", "entries", "reply-drafter.json");
        Directory.CreateDirectory(Path.Combine(_catalogPath, "entries"));
        File.Copy(sample, Path.Combine(_catalogPath, "entries", "reply-drafter.json"));
    }

    public void Dispose()
    {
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
            builder.UseSetting("Host:Shokunin:Persistence", "FileSystem");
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

    private static readonly GateEvidence[] UpstreamEvidence =
    [
        new("evals", "Triage evals, 48 of 50 passed", "https://example.com/evals/triage", "sha256:evals", null),
        new("owner-signoff", "Owner sign-off", null, "sha256:signoff", null),
    ];

    private sealed record UpstreamView(CatalogUpstreamConfig? Config);

    [Fact]
    public async Task APullFilesOneProposalPerDifferenceAndTheCatalogChangesOnlyOnApproval()
    {
        await using var factory = CreateFactory();
        var (agent, person) = Clients(factory);

        // Upstream: a new agent with its evidence, a newer reply drafter, and a file that is not a valid entry.
        WriteUpstream("entries", "triage-helper", Entry("triage-helper", "1.0.0"));
        WriteUpstream("evidence", "triage-helper", UpstreamEvidence);
        var drafter = CatalogEntryRules.Parse(await File.ReadAllTextAsync(Path.Combine(_catalogPath, "entries", "reply-drafter.json")))!;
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

        // The pull files proposals; it writes nothing.
        var pullResponse = await agent.PostAsync("/api/catalog/upstream/pull", null);
        Assert.True(pullResponse.IsSuccessStatusCode, await pullResponse.Content.ReadAsStringAsync());
        var pull = (await pullResponse.Content.ReadFromJsonAsync<CatalogUpstreamPullResult>())!;
        Assert.Equal(new[] { "reply-drafter", "triage-helper" }, pull.Proposed.Select(p => p.Id).ToArray());
        Assert.False(File.Exists(Path.Combine(_catalogPath, "entries", "triage-helper.json")));

        var admit = (await agent.GetFromJsonAsync<GateSubmissionRecord>($"/api/gate/submissions/{pull.Proposed[1].GateItemId}"))!;
        var upstream = Assert.Single(admit.Proposal.Evidence!, e => e.Kind == CatalogUpstreamService.EvidenceKind);
        Assert.Equal(GateEvidenceHash(Path.Combine(_upstreamPath, "catalog", "entries", "triage-helper.json")), upstream.Hash);
        Assert.Contains(admit.Proposal.Evidence!, e => e.Kind == "evals");
        Assert.Empty(admit.MissingEvidence ?? []);

        // The update came without evals, so the Gate policy holds it until someone adds them.
        var update = (await agent.GetFromJsonAsync<GateSubmissionRecord>($"/api/gate/submissions/{pull.Proposed[0].GateItemId}"))!;
        Assert.Contains("evals", update.MissingEvidence ?? []);

        // Pulling again files nothing new: both changes already wait exactly as the upstream has them.
        var again = await (await agent.PostAsync("/api/catalog/upstream/check", null)).Content.ReadFromJsonAsync<CatalogUpstreamCheck>();
        Assert.Empty(again!.Changes);

        // Approving the admission writes the upstream's entry.
        (await person.PostAsJsonAsync($"/api/gate/submissions/{admit.GateItemId}/decide", new GateDecisionRequest("approve", null))).EnsureSuccessStatusCode();
        await GateTestSupport.WaitForStatusAsync(agent, admit.GateItemId, GateLifecycle.Applied);
        await WaitFor(() => File.Exists(Path.Combine(_catalogPath, "entries", "triage-helper.json")));

        // When the upstream retires it, the next check proposes the retirement; a changed upstream for an agent that
        // already waits is reported, not filed.
        File.Delete(Path.Combine(_upstreamPath, "catalog", "entries", "triage-helper.json"));
        WriteUpstream("retired", "triage-helper", Entry("triage-helper", "1.0.0"));
        WriteUpstream("entries", "reply-drafter", drafter with { Version = "1.2.0" });
        var retire = await (await agent.PostAsync("/api/catalog/upstream/check", null)).Content.ReadFromJsonAsync<CatalogUpstreamCheck>();
        var byId = retire!.Changes.ToDictionary(c => c.Id);
        Assert.Equal("retire", byId["triage-helper"].Action);
        Assert.Null(byId["triage-helper"].Blocked);
        Assert.NotNull(byId["reply-drafter"].Blocked);

        var second = (await (await agent.PostAsync("/api/catalog/upstream/pull", null)).Content.ReadFromJsonAsync<CatalogUpstreamPullResult>())!;
        Assert.Equal("triage-helper", Assert.Single(second.Proposed).Id);
        Assert.Equal("reply-drafter", Assert.Single(second.Skipped).Id);
    }

    [Fact]
    public async Task TheGitHubReaderReadsTheCatalogFolderOfTheResolvedCommit()
    {
        const string Sha = "0123456789abcdef0123456789abcdef01234567";
        var archive = TarGz(new Dictionary<string, string>
        {
            ["acme-catalog-0123456/README.md"] = "# not part of the catalog",
            ["acme-catalog-0123456/catalog/entries/triage-helper.json"] = JsonSerializer.Serialize(Entry("triage-helper", "1.0.0"), Web),
            ["acme-catalog-0123456/catalog/evidence/triage-helper.json"] = JsonSerializer.Serialize(UpstreamEvidence, Web),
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
            Assert.Equal($"https://github.com/acme/catalog/blob/{Sha}/catalog/entries/triage-helper.json", file.Uri);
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
