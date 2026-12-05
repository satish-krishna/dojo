using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dojo.Host.Gate;
using Dojo.Host.Identity;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>
/// Evidence on proposals, revisions of a proposal that was sent back, decisions bound to the revision the person saw,
/// and the evidence policy read from the deployment's data.
/// </summary>
public sealed class GateEvidenceAndRevisionTests : IDisposable
{
    private const string Secret = "desktop-secret-for-evidence-tests";

    private readonly string _dataPath = Path.Combine(Path.GetTempPath(), $"dojo-gate-evidence-{Guid.NewGuid():N}");
    private readonly string _policyPath = Path.Combine(Path.GetTempPath(), $"dojo-gate-policy-{Guid.NewGuid():N}.json");

    public GateEvidenceAndRevisionTests()
    {
        File.WriteAllText(_policyPath, """
            {
              "version": 1,
              "rules": [
                { "module": "requests", "action": "*", "requireEvidence": ["review"] },
                { "module": "requests", "action": "send", "requireEvidence": ["test-run", "review"] }
              ]
            }
            """);
    }

    public void Dispose()
    {
        if (Directory.Exists(_dataPath))
        {
            Directory.Delete(_dataPath, recursive: true);
        }

        File.Delete(_policyPath);
    }

    private static string DeploymentPath()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "shell", "deployments")))
        {
            dir = dir.Parent;
        }
        return Path.Combine(dir!.FullName, "shell", "deployments", "dojo");
    }

    private WebApplicationFactory<Program> CreateFactory(string? policyPath = null) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("Host:DeploymentPath", DeploymentPath());
            builder.UseSetting("Host:DeploymentsRootPath", Path.GetDirectoryName(DeploymentPath()));
            builder.UseSetting("Host:Shokunin:Mode", "Embedded");
            builder.UseSetting("Host:Shokunin:Persistence", "FileSystem");
            builder.UseSetting("Host:Shokunin:DataPath", _dataPath);
            builder.UseSetting("Host:Auth:DesktopSecret", Secret);
            builder.UseSetting("Host:Gate:PolicyPath", policyPath ?? _policyPath);
        });

    private static HttpClient Person(WebApplicationFactory<Program> factory)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add(DojoActor.DesktopSecretHeader, Secret);
        return client;
    }

    private static GateProposalRequest Proposal(string key, IReadOnlyList<GateEvidence>? evidence = null) =>
        new(
            ModuleId: "requests",
            ResourceType: "support.reply",
            ResourceId: "req-9",
            Action: "send",
            Title: "Reply to request 9",
            Summary: "First draft.",
            DraftRef: "draft-9a",
            DraftHash: "sha256:9a",
            Preview: new GatePreview("markdown", JsonDocument.Parse("\"Hello\"").RootElement),
            ContextRefs: null,
            WorkflowId: null,
            IdempotencyKey: key)
        {
            Evidence = evidence,
        };

    private static async Task<GateSubmissionRecord> Read(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        Assert.Equal(expected, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<GateSubmissionRecord>())!;
    }

    [Fact]
    public async Task ARevisionWithTheMissingEvidenceIsApprovedOnlyOnTheRevisionThePersonSaw()
    {
        await using var factory = CreateFactory();
        var delivered = new List<GateEffectCallbackPayload>();
        factory.Services.GetRequiredService<GateService>().RegisterInProcessEffectHandler("requests", (payload, _) =>
        {
            delivered.Add(payload);
            return Task.FromResult(true);
        });

        var agent = factory.CreateClient();
        var person = Person(factory);

        var submitted = await agent.PostAsJsonAsync("/api/gate/submissions", Proposal("ev-1", [new GateEvidence("test-run", "Unit tests", "https://ci.example/runs/1", "sha256:t1", "212 passed")]));
        var id = (await submitted.Content.ReadFromJsonAsync<GateSubmissionResponse>())!.GateItemId;

        var item = await person.GetFromJsonAsync<GateSubmissionRecord>($"/api/gate/submissions/{id}");
        Assert.Equal(["review", "test-run"], item!.RequiredEvidence.Order().ToArray());
        Assert.Equal(["review"], item.MissingEvidence.ToArray());
        Assert.Single(item.Revisions);

        var blocked = await person.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("approve", null));
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        Assert.Contains("review", await blocked.Content.ReadAsStringAsync());

        await Read(await person.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("decline", "Needs a review")));

        var early = await agent.PostAsJsonAsync($"/api/gate/submissions/{id}/revise", new GateRevisionRequest("", "", null, null, null, null));
        Assert.Equal(HttpStatusCode.BadRequest, early.StatusCode);

        var revised = await Read(await agent.PostAsJsonAsync($"/api/gate/submissions/{id}/revise", new GateRevisionRequest(
            "draft-9b",
            "sha256:9b",
            "Second draft, reviewed.",
            null,
            [new GateEvidence("test-run", "Unit tests", "https://ci.example/runs/2", "sha256:t2", null), new GateEvidence("review", "Peer review", "https://reviews.example/9", null, "Approved by the reviewer agent")],
            "Added the review")));
        Assert.Equal("awaiting_approval", revised.Status);
        Assert.Equal(2, revised.Revision);
        Assert.Equal("draft-9b", revised.Proposal.DraftRef);
        Assert.Empty(revised.MissingEvidence);
        Assert.Equal([1, 2], revised.Revisions.Select(r => r.Revision).ToArray());
        Assert.Null(revised.DecidedBySubject);

        var stale = await person.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("approve", null) { Revision = 1 });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);

        var approved = await Read(await person.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("approve", "Good now") { Revision = 2 }));
        Assert.Equal(2, approved.DecidedRevision);

        var applied = await GateTestSupport.WaitForStatusAsync(person, id, "applied");
        var payload = Assert.Single(delivered);
        Assert.Equal(2, payload.Revision);
        Assert.Equal("draft-9b", payload.DraftRef);
        Assert.Equal("sha256:9b", payload.DraftHash);
        Assert.Equal(
            ["submitted", "declined", "revised", "approved", "effect_executed"],
            applied.AuditTrail.Select(a => a.Event).ToArray());
        Assert.Equal("revision 2 (draft draft-9b): Added the review", applied.AuditTrail[2].Detail);
    }

    [Fact]
    public async Task EvidenceIsCheckedAndOnlyTheSubmitterOrThePersonMayRevise()
    {
        await using var factory = CreateFactory();
        var agent = factory.CreateClient();
        var person = Person(factory);

        var badKind = await agent.PostAsJsonAsync("/api/gate/submissions", Proposal("ev-bad", [new GateEvidence("Test Run", "Tests", null, null, null)]));
        Assert.Equal(HttpStatusCode.BadRequest, badKind.StatusCode);

        var badLink = await agent.PostAsJsonAsync("/api/gate/submissions", Proposal("ev-link", [new GateEvidence("review", "Review", "not a link", null, null)]));
        Assert.Equal(HttpStatusCode.BadRequest, badLink.StatusCode);

        var submitted = await person.PostAsJsonAsync("/api/gate/submissions", Proposal("ev-persons"));
        var id = (await submitted.Content.ReadFromJsonAsync<GateSubmissionResponse>())!.GateItemId;
        var revision = new GateRevisionRequest("draft-x", "sha256:x", null, null, null, null);

        // Only a proposal that was sent back takes a revision.
        Assert.Equal(HttpStatusCode.Conflict, (await person.PostAsJsonAsync($"/api/gate/submissions/{id}/revise", revision)).StatusCode);

        await Read(await person.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("decline", "Redo")));
        Assert.Equal(HttpStatusCode.Forbidden, (await agent.PostAsJsonAsync($"/api/gate/submissions/{id}/revise", revision)).StatusCode);
        Assert.Equal(2, (await Read(await person.PostAsJsonAsync($"/api/gate/submissions/{id}/revise", revision))).Revision);
    }

    [Fact]
    public void AnInvalidPolicyStopsTheHost()
    {
        var bad = Path.Combine(Path.GetTempPath(), $"dojo-gate-policy-bad-{Guid.NewGuid():N}.json");
        File.WriteAllText(bad, """{ "version": 1, "rules": [ { "module": "requests", "requireEvidence": [] } ] }""");
        try
        {
            using var factory = CreateFactory(bad);
            var error = Assert.ThrowsAny<Exception>(() => factory.CreateClient());
            Assert.Contains("requireEvidence", error.ToString());
        }
        finally
        {
            File.Delete(bad);
        }
    }

    [Fact]
    public void TheSamplePolicyInTheRepositoryIsValid()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "host", "samples")))
        {
            dir = dir.Parent;
        }

        var policy = GatePolicy.Load(Path.Combine(dir!.FullName, "host", "samples", "gate-policy.sample.json"), dir.FullName);
        var proposal = Proposal("sample") with { ModuleId = "knowledge" };
        Assert.Equal(["review"], policy.Required(proposal).ToArray());
    }
}
