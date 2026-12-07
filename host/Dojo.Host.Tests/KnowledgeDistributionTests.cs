using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Dojo.Host.Knowledge;
using Dojo.Host.Options;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using Xunit;

namespace Dojo.Host.Tests;

public sealed class KnowledgeDistributionTests
{
    private static string RepoPath(params string[] segments)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "knowledge", "catalog")))
        {
            dir = dir.Parent;
        }
        Assert.NotNull(dir);
        return Path.Combine([dir!.FullName, .. segments]);
    }

    private static byte[] CreateKitZip(string systemId, string version, string name)
    {
        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            void Add(string path, string content)
            {
                var entry = archive.CreateEntry(path);
                using var writer = new StreamWriter(entry.Open(), Encoding.UTF8);
                writer.Write(content);
            }

            Add($"systems/{systemId}/manifest.json", JsonSerializer.Serialize(new
            {
                schemaVersion = 1,
                systemId,
                name,
                version,
                owner = "Platform Team",
                domain = "Operations",
                summary = $"Pulled {name} v{version} package.",
                generatedAt = "2026-12-04T10:00:00Z",
                freshnessSlaDays = 30,
                tags = new[] { "pulled" },
                screenshots = Array.Empty<object>(),
            }));
            Add($"systems/{systemId}/capabilities.json", JsonSerializer.Serialize(new
            {
                schemaVersion = 1,
                systemId,
                version,
                capabilities = new[]
                {
                    new
                    {
                        id = $"cap.{systemId}.core",
                        name = "Core capability",
                        domain = "Operations",
                        status = "supported",
                        summary = "Verified capability from upstream pull.",
                        actors = new[] { "Operator" },
                        rules = Array.Empty<string>(),
                        limits = Array.Empty<string>(),
                        relatedSystems = Array.Empty<string>(),
                        sharedConcepts = Array.Empty<string>(),
                        screenshotIds = Array.Empty<string>(),
                    }
                },
                knownGaps = Array.Empty<object>(),
                integrations = Array.Empty<object>(),
                concepts = Array.Empty<object>(),
            }));
            Add($"systems/{systemId}/overview.md", $"# {name}\n\nPulled v{version}.\n");
        }
        return ms.ToArray();
    }

    [Fact]
    public async Task RegistersRuntimeSourcePersistsToRegistryAndPullsFromSharedFolderWithSha256Verification()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), $"dojo-dist-test-{Guid.NewGuid():N}");
        var sharedDir = Path.Combine(tempRoot, "shared-upstream");
        var cacheDir = Path.Combine(tempRoot, "cache");
        var registryPath = Path.Combine(tempRoot, "kb-registry.json");
        Directory.CreateDirectory(sharedDir);

        try
        {
            var zipBytes = CreateKitZip("inventory-hub", "2.1.0", "Inventory Hub");
            var zipSha = Convert.ToHexString(SHA256.HashData(zipBytes)).ToLowerInvariant();
            File.WriteAllBytes(Path.Combine(sharedDir, "inventory-hub-knowledge-workspace.zip"), zipBytes);
            File.WriteAllText(Path.Combine(sharedDir, "inventory-hub-latest.json"), JsonSerializer.Serialize(new
            {
                schemaVersion = 1,
                systemId = "inventory-hub",
                version = "2.1.0",
                sha256 = zipSha,
                assetFile = "inventory-hub-knowledge-workspace.zip",
                generatedAt = "2026-12-04T10:00:00Z",
            }));

            WebApplicationFactory<Program> MakeFactory() => new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
            {
                b.UseEnvironment("Testing");
                b.UseSetting("Host:Shokunin:DataPath", Path.Combine(Path.GetDirectoryName(registryPath)!, "shokunin"));
                b.ConfigureAppConfiguration((_, cfg) => cfg.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Host:DeploymentPath"] = RepoPath("shell", "deployments", "dojo"),
                    ["Host:DeploymentsRootPath"] = RepoPath("shell", "deployments"),
                    ["Host:ValidateBrandOnStartup"] = "true",
                    ["Host:Knowledge:CatalogPath"] = RepoPath("knowledge", "catalog"),
                    ["Host:Knowledge:ContextPath"] = RepoPath("intent"),
                    ["Host:Knowledge:SampleFixturesPath"] = "",
                    ["Host:Knowledge:TemplatesRootPath"] = RepoPath("knowledge"),
                    ["Host:Knowledge:RegistryPath"] = registryPath,
                    ["Host:Knowledge:CachePath"] = cacheDir,
                }));
            });

            using (var factory1 = MakeFactory())
            using (var client = factory1.CreateClient())
            {
                // 1. Dojo's own context folder (intent/dojo/context/dojo/) is loaded as it is.
                var initial = await client.GetFromJsonAsync<KnowledgeOverviewResponse>("/api/modules/knowledge/overview");
                Assert.Contains(initial!.Systems, s => s.SystemId == "dojo" && s.Distribution?.Type == "github-release");

                // 2. Register a brand-new KB system at runtime pointing to shared-folder.
                var regResp = await client.PostAsJsonAsync("/api/modules/knowledge/sources", new KnowledgeRegisterSourceRequest(
                    SystemId: "inventory-hub",
                    Name: "Inventory Hub",
                    Owner: "Supply Chain Team",
                    Domain: "Logistics",
                    Summary: "Tracks warehouse stock levels.",
                    Distribution: new KnowledgeDistributionConfig("shared-folder", sharedDir)));
                Assert.Equal(HttpStatusCode.Created, regResp.StatusCode);

                // 3. Probe upstream version -> detects v2.1.0 available!
                var probeResp = await client.PostAsync("/api/modules/knowledge/check-upstream?systemId=inventory-hub", null);
                probeResp.EnsureSuccessStatusCode();
                var probes = await probeResp.Content.ReadFromJsonAsync<List<KnowledgeUpstreamProbe>>();
                Assert.Single(probes!);
                Assert.Equal("update-available", probes![0].Status);
                Assert.Equal("2.1.0", probes[0].UpstreamVersion);

                // 4. Pull upstream package -> SHA-256 verified & loaded live!
                var pullResp = await client.PostAsync("/api/modules/knowledge/systems/inventory-hub/pull-upstream", null);
                pullResp.EnsureSuccessStatusCode();
                var pull = await pullResp.Content.ReadFromJsonAsync<KnowledgePullResult>();
                Assert.True(pull!.Updated);
                Assert.Equal("2.1.0", pull.Version);
            }

            // 5. Simulate restart: runtime-registered system and pulled v2.1.0 survive via RegistryPath + CachePath!
            using (var factory2 = MakeFactory())
            using (var client2 = factory2.CreateClient())
            {
                var afterRestart = await client2.GetFromJsonAsync<KnowledgeOverviewResponse>("/api/modules/knowledge/overview");
                Assert.Contains(afterRestart!.Systems, s => s.SystemId == "inventory-hub" && s.LatestVersion == "2.1.0" && s.CapabilityCount == 1);
            }
        }
        finally
        {
            try { if (Directory.Exists(tempRoot)) Directory.Delete(tempRoot, recursive: true); } catch { }
        }
    }

    [Fact]
    public async Task GitHubProviderUsesPatForPrivateRepoAndStripsAuthOnRedirect()
    {
        var zipBytes = CreateKitZip("dojo", "1.2.0", "Dojo Platform");
        var zipSha = Convert.ToHexString(SHA256.HashData(zipBytes)).ToLowerInvariant();
        var pointerJson = JsonSerializer.Serialize(new
        {
            schemaVersion = 1,
            systemId = "dojo",
            version = "1.2.0",
            sha256 = zipSha,
            assetFile = "dojo-knowledge-workspace.zip",
            generatedAt = "2026-12-04T11:00:00Z",
        });

        var sawApiAuth = false;
        var sawRedirectAuthLeak = false;

        var handler = new StubHttpHandler(req =>
        {
            var url = req.RequestUri!.ToString();
            if (url == "https://api.github.test/repos/satish-krishna/dojo/releases/latest")
            {
                if (req.Headers.Authorization?.Parameter != "ghp_test_private_pat")
                    return new HttpResponseMessage(HttpStatusCode.NotFound);
                sawApiAuth = true;
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(JsonSerializer.Serialize(new
                    {
                        tag_name = "v1.2.0",
                        html_url = "https://github.com/satish-krishna/dojo/releases/tag/v1.2.0",
                        published_at = "2026-12-04T11:00:00Z",
                        assets = new[]
                        {
                            new { name = "dojo-latest.json", url = "https://api.github.test/repos/satish-krishna/dojo/releases/assets/101" },
                            new { name = "dojo-knowledge-workspace.zip", url = "https://api.github.test/repos/satish-krishna/dojo/releases/assets/102" },
                        },
                    }), Encoding.UTF8, "application/json"),
                };
            }
            if (url.EndsWith("/assets/101", StringComparison.Ordinal))
            {
                if (req.Headers.Authorization?.Parameter != "ghp_test_private_pat")
                    return new HttpResponseMessage(HttpStatusCode.Unauthorized);
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(pointerJson) };
            }
            if (url.EndsWith("/assets/102", StringComparison.Ordinal))
            {
                if (req.Headers.Authorization?.Parameter != "ghp_test_private_pat")
                    return new HttpResponseMessage(HttpStatusCode.Unauthorized);
                var redirect = new HttpResponseMessage(HttpStatusCode.Found);
                redirect.Headers.Location = new Uri("https://objects.storage.test/signed-dojo.zip");
                return redirect;
            }
            if (url == "https://objects.storage.test/signed-dojo.zip")
            {
                if (req.Headers.Authorization is not null) sawRedirectAuthLeak = true;
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(zipBytes) };
            }
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        var options = Microsoft.Extensions.Options.Options.Create(new DojoHostOptions
        {
            Knowledge = new KnowledgeOptions
            {
                GitHubApiBaseUrl = "https://api.github.test",
                AuthProfiles = new Dictionary<string, KnowledgeAuthProfileOptions>(StringComparer.OrdinalIgnoreCase)
                {
                    ["gh-private"] = new() { Token = "ghp_test_private_pat" },
                },
            },
        });

        var provider = new GitHubReleaseDistributionProvider(options, new HttpClient(handler));
        var config = new KnowledgeDistributionConfig(
            "github-release",
            "https://github.com/satish-krishna/dojo",
            AssetName: "dojo-knowledge-workspace.zip",
            PointerAsset: "dojo-latest.json",
            AuthProfileRef: "gh-private");

        var probe = await provider.CheckLatestAsync("dojo", "1.0.0", "old-sha", config, CancellationToken.None);
        Assert.True(sawApiAuth);
        Assert.Equal("update-available", probe.Status);
        Assert.Equal("1.2.0", probe.UpstreamVersion);
        Assert.Equal(zipSha, probe.UpstreamSha256);

        var download = await provider.DownloadPackageAsync("dojo", config, CancellationToken.None);
        Assert.Null(download.Error);
        Assert.Equal(zipBytes, download.ZipBytes);
        Assert.False(sawRedirectAuthLeak);
    }

    [Fact]
    public async Task ConfluenceProviderReadsPointerAttachmentAndDownloadsZip()
    {
        var zipBytes = CreateKitZip("billing", "1.4.0", "Billing Core");
        var zipSha = Convert.ToHexString(SHA256.HashData(zipBytes)).ToLowerInvariant();
        var pointerJson = JsonSerializer.Serialize(new
        {
            schemaVersion = 1,
            systemId = "billing",
            version = "1.4.0",
            sha256 = zipSha,
            assetFile = "billing-knowledge-workspace.zip",
        });

        var handler = new StubHttpHandler(req =>
        {
            var url = req.RequestUri!.ToString();
            if (req.Headers.Authorization?.Scheme != "Basic")
                return new HttpResponseMessage(HttpStatusCode.Unauthorized);

            if (url == "https://company.atlassian.test/wiki/api/v2/pages/98765/attachments?limit=50")
            {
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(JsonSerializer.Serialize(new
                    {
                        results = new[]
                        {
                            new { title = "billing-latest.json", downloadLink = "/wiki/download/attachments/98765/billing-latest.json" },
                            new { title = "billing-knowledge-workspace.zip", downloadLink = "/wiki/download/attachments/98765/billing-knowledge-workspace.zip" },
                        },
                    }), Encoding.UTF8, "application/json"),
                };
            }
            if (url.EndsWith("billing-latest.json", StringComparison.Ordinal))
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(pointerJson) };
            if (url.EndsWith("billing-knowledge-workspace.zip", StringComparison.Ordinal))
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(zipBytes) };
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });

        var options = Microsoft.Extensions.Options.Options.Create(new DojoHostOptions
        {
            Knowledge = new KnowledgeOptions
            {
                AuthProfiles = new Dictionary<string, KnowledgeAuthProfileOptions>(StringComparer.OrdinalIgnoreCase)
                {
                    ["conf-ro"] = new() { Username = "bot@company.test", Token = "conf_api_token" },
                },
            },
        });

        var provider = new ConfluenceAttachmentDistributionProvider(options, new HttpClient(handler));
        var config = new KnowledgeDistributionConfig(
            "confluence-attachment",
            "https://company.atlassian.test/wiki/pages/98765",
            AuthProfileRef: "conf-ro");

        var probe = await provider.CheckLatestAsync("billing", "1.0.0", "old-sha", config, CancellationToken.None);
        Assert.Equal("update-available", probe.Status);
        Assert.Equal("1.4.0", probe.UpstreamVersion);

        var dl = await provider.DownloadPackageAsync("billing", config, CancellationToken.None);
        Assert.Null(dl.Error);
        Assert.Equal(zipBytes, dl.ZipBytes);
    }

    private sealed class StubHttpHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(responder(request));
    }
}
