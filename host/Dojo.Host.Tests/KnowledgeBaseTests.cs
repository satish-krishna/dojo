using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Dojo.Host.Gate;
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

public sealed class KnowledgeBaseTests
{
    private static string RepoPath(params string[] segments)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "knowledge", "samples")))
        {
            dir = dir.Parent;
        }
        Assert.NotNull(dir);
        return Path.Combine([dir!.FullName, .. segments]);
    }

    private static WebApplicationFactory<Program> CreateFactory(string? catalogPath = null, string? sampleFixturesPath = null)
    {
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("Host:Shokunin:DataPath", Path.Combine(Path.GetTempPath(), $"dojo-shokunin-kbtest-{Guid.NewGuid():N}"));
            builder.ConfigureAppConfiguration((_, config) =>
            {
                config.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Host:DeploymentPath"] = RepoPath("shell", "deployments", "dojo"),
                    ["Host:DeploymentsRootPath"] = RepoPath("shell", "deployments"),
                    ["Host:ValidateBrandOnStartup"] = "true",
                    ["Host:Knowledge:CatalogPath"] = catalogPath,
                    ["Host:Knowledge:SampleFixturesPath"] = sampleFixturesPath ?? RepoPath("knowledge", "samples"),
                    ["Host:Knowledge:TemplatesRootPath"] = RepoPath("knowledge"),
                });
            });
            builder.ConfigureServices(services =>
            {
                services.AddAuthentication("KbTest")
                    .AddScheme<AuthenticationSchemeOptions, KbTestAuthHandler>("KbTest", _ => { });
            });
        });
    }

    [Fact]
    public async Task OverviewListsMultipleSystemsLandscapeArticlesAndFreshnessUpdates()
    {
        using var factory = CreateFactory();
        using var client = factory.CreateClient();

        var overview = await client.GetFromJsonAsync<KnowledgeOverviewResponse>("/api/modules/knowledge/overview");
        Assert.NotNull(overview);
        Assert.Equal(2, overview!.Systems.Count);
        Assert.Contains(overview.Systems, s => s.SystemId == "acme-billing" && s.LatestVersion == "1.1.0");
        Assert.Contains(overview.Systems, s => s.SystemId == "acme-claims" && s.LatestVersion == "1.0.0");
        Assert.NotEmpty(overview.Articles);
        Assert.NotEmpty(overview.Workspaces);
        Assert.Contains("flowchart LR", overview.Landscape.MermaidDiagram);
        Assert.Contains(overview.Landscape.SharedConcepts, c => c.Name == "Customer ID" && c.SystemIds.Count == 2);
    }

    [Fact]
    public async Task DownloadBundleCreatesPortableMultiSystemClaudeZipAndUpdatesFreshness()
    {
        using var factory = CreateFactory();
        using var client = factory.CreateClient();

        // Check freshness with an older local v1.0.0 manifest first.
        var freshnessRes = await client.PostAsJsonAsync("/api/modules/knowledge/freshness", new KnowledgeFreshnessRequest(
        [
            new KnowledgeLocalSystemRef("acme-billing", "1.0.0", null),
            new KnowledgeLocalSystemRef("acme-claims", "1.0.0", null),
        ]));
        freshnessRes.EnsureSuccessStatusCode();
        var freshness = await freshnessRes.Content.ReadFromJsonAsync<KnowledgeFreshnessResponse>();
        Assert.NotNull(freshness);
        Assert.True(freshness!.HasUpdates);
        Assert.Equal(1, freshness.OutdatedCount);

        // Download a combined multi-system bundle.
        var dlRes = await client.PostAsJsonAsync("/api/modules/knowledge/bundles/download", new KnowledgeBundleRequest(
            "Billing & Claims",
            ["acme-billing", "acme-claims"],
            ["intent-writing-guide"]));
        dlRes.EnsureSuccessStatusCode();
        Assert.Equal("application/zip", dlRes.Content.Headers.ContentType?.MediaType);

        var bytes = await dlRes.Content.ReadAsByteArrayAsync();
        using var zip = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
        var entries = zip.Entries.Select(e => e.FullName).ToHashSet(StringComparer.Ordinal);

        Assert.Contains("CLAUDE.md", entries);
        Assert.Contains("workspace-manifest.json", entries);
        Assert.Contains("index.html", entries);
        Assert.Contains(".claude/skills/system-enquiry/SKILL.md", entries);
        Assert.Contains(".claude/skills/gap-analysis/SKILL.md", entries);
        Assert.DoesNotContain(".claude/skills/draft-intent/SKILL.md", entries);
        Assert.Contains("cross-system/landscape.md", entries);
        Assert.Contains("cross-system/shared-concepts.md", entries);
        Assert.Contains("systems/acme-billing/capabilities.json", entries);
        Assert.Contains("systems/acme-billing/screenshots/partial-refund-modal.svg", entries);
        Assert.Contains("systems/acme-claims/capabilities.json", entries);
        Assert.Contains("articles/intent-writing-guide.md", entries);

        // After download, user's freshness for billing should now be current.
        var after = await client.GetFromJsonAsync<KnowledgeOverviewResponse>("/api/modules/knowledge/overview");
        Assert.NotNull(after);
        var billing = after!.Systems.Single(s => s.SystemId == "acme-billing");
        Assert.Equal("1.1.0", billing.UserDownloadedVersion);
        Assert.False(billing.UpdateAvailable);
    }

    [Fact]
    public async Task ServesScreenshotsDiffAndSearchAcrossMultipleSystems()
    {
        using var factory = CreateFactory();
        using var client = factory.CreateClient();

        var shotRes = await client.GetAsync("/api/modules/knowledge/systems/acme-billing/screenshots/partial-refund-modal.svg");
        shotRes.EnsureSuccessStatusCode();
        Assert.Equal("image/svg+xml", shotRes.Content.Headers.ContentType?.MediaType);

        var diff = await client.GetFromJsonAsync<KnowledgeDiffResponse>("/api/modules/knowledge/systems/acme-billing/diff?from=1.0.0&to=1.1.0");
        Assert.NotNull(diff);
        Assert.Single(diff!.AddedCapabilities);
        Assert.Single(diff.ClosedGaps);

        var search = await client.GetFromJsonAsync<KnowledgeSearchResponse>("/api/modules/knowledge/search?q=refund");
        Assert.NotNull(search);
        Assert.True(search!.TotalHits >= 2);
    }

    [Fact]
    public async Task RejectsSecretLeaksAndPublishesNewSystemOnlyAfterHumanGateApproval()
    {
        using var factory = CreateFactory();
        using var client = factory.CreateClient();

        // 1. Secret scan must block a draft containing a token.
        var badDraft = await client.PostAsJsonAsync("/api/modules/knowledge/drafts", new KnowledgeDraftRequest(
            Kind: "system-register",
            SystemId: "acme-notifications",
            Name: "Sample Notification Hub",
            Owner: "Sample Platform Team",
            Domain: "Messaging",
            Version: "1.0.0",
            Title: null,
            Summary: "Authorization: Bearer super_secret_token_1234567890abcdef",
            SharePointUrl: null,
            BodyMarkdown: null,
            TargetSystems: null,
            Tags: ["sample"],
            Files: null));
        Assert.Equal(HttpStatusCode.BadRequest, badDraft.StatusCode);

        // 2. Clean draft creates draftRef/draftHash without mutating published systems.
        var okDraftRes = await client.PostAsJsonAsync("/api/modules/knowledge/drafts", new KnowledgeDraftRequest(
            Kind: "system-register",
            SystemId: "acme-notifications",
            Name: "Sample Notification Hub",
            Owner: "Sample Platform Team",
            Domain: "Messaging",
            Version: "1.0.0",
            Title: "Add Sample Notification Hub",
            Summary: "Sends email and webhook notifications for billing and claims events.",
            SharePointUrl: "https://example.sharepoint.com/sites/sample-kb/acme-notifications",
            BodyMarkdown: null,
            TargetSystems: null,
            Tags: ["sample", "notifications"],
            Files: null));
        okDraftRes.EnsureSuccessStatusCode();
        var draft = await okDraftRes.Content.ReadFromJsonAsync<KnowledgeDraftResponse>();
        Assert.NotNull(draft);

        var beforeApprove = await client.GetFromJsonAsync<KnowledgeOverviewResponse>("/api/modules/knowledge/overview");
        Assert.DoesNotContain(beforeApprove!.Systems, s => s.SystemId == "acme-notifications");

        // 3. Submit to Gate and approve as authenticated human.
        var submitRes = await client.PostAsJsonAsync("/api/gate/submissions", new GateProposalRequest(
            ModuleId: "knowledge",
            ResourceType: draft!.ResourceType,
            ResourceId: draft.ResourceId,
            Action: draft.Action,
            Title: draft.Title,
            Summary: draft.Summary,
            DraftRef: draft.DraftRef,
            DraftHash: draft.DraftHash,
            Preview: new GatePreview("markdown", JsonSerializer.SerializeToElement(draft.PreviewMarkdown)),
            ContextRefs: null,
            WorkflowId: null,
            IdempotencyKey: $"kb-add-{Guid.NewGuid():N}"));
        Assert.Equal(HttpStatusCode.Accepted, submitRes.StatusCode);
        var submitted = await submitRes.Content.ReadFromJsonAsync<GateSubmissionResponse>();

        using var approveReq = new HttpRequestMessage(HttpMethod.Post, $"/api/gate/submissions/{submitted!.GateItemId}/decide")
        {
            Content = JsonContent.Create(new GateDecisionRequest("approve", "Verified no secrets and clear business language.")),
        };
        approveReq.Headers.Add("X-Test-Actor", "human");
        var decideRes = await client.SendAsync(approveReq);
        decideRes.EnsureSuccessStatusCode();
        await GateTestSupport.WaitForStatusAsync(client, submitted.GateItemId, "applied");

        // 4. Third system is now live in the Knowledge Base!
        var afterApprove = await client.GetFromJsonAsync<KnowledgeOverviewResponse>("/api/modules/knowledge/overview");
        Assert.Contains(afterApprove!.Systems, s => s.SystemId == "acme-notifications" && s.LatestVersion == "1.0.0");
    }

    [Fact]
    public async Task LoadsFromConfiguredCatalogPathWithoutSampleFixtures()
    {
        using var factory = CreateFactory(
            catalogPath: RepoPath("knowledge", "samples"),
            sampleFixturesPath: "");
        using var client = factory.CreateClient();

        var overview = await client.GetFromJsonAsync<KnowledgeOverviewResponse>("/api/modules/knowledge/overview");
        Assert.NotNull(overview);
        Assert.Equal(2, overview!.Systems.Count);
        Assert.Contains(overview.Systems, s => s.SystemId == "acme-billing");
    }

    private sealed class KbTestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-Actor", out var actor))
                return Task.FromResult(AuthenticateResult.NoResult());

            var claims = new List<Claim>
            {
                new("sub", "user:kb-reviewer"),
                new("name", "Knowledge Reviewer"),
                new("actor_type", actor.ToString()),
            };
            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }
}
