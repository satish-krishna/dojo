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
/// Version 2 of the Gate's lifecycle on the embedded engine: send back, stop, reopen and withdraw; an approved change
/// applied in the background with bounded retries, then waiting for the person; idempotency the store enforces; paged
/// listing; and the audit trail read from the engine's transition log.
/// </summary>
public sealed class GateLifecycleTests : IDisposable
{
    private const string Secret = "desktop-secret-for-lifecycle-tests";

    private readonly string _dataPath = Path.Combine(Path.GetTempPath(), $"dojo-gate-lifecycle-{Guid.NewGuid():N}");

    public void Dispose()
    {
        if (Directory.Exists(_dataPath))
        {
            Directory.Delete(_dataPath, recursive: true);
        }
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

    private WebApplicationFactory<Program> CreateFactory() =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("Host:DeploymentPath", DeploymentPath());
            builder.UseSetting("Host:DeploymentsRootPath", Path.GetDirectoryName(DeploymentPath()));
            builder.UseSetting("Host:Shokunin:Mode", "Embedded");
            builder.UseSetting("Host:Shokunin:Persistence", "FileSystem");
            builder.UseSetting("Host:Shokunin:DataPath", _dataPath);
            builder.UseSetting("Host:Auth:DesktopSecret", Secret);
            builder.UseSetting("Host:Gate:EffectRetryInterval", "00:00:00.200");
            builder.UseSetting("Host:Gate:EffectMaxRetries", "1");
        });

    private static HttpClient Person(WebApplicationFactory<Program> factory)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add(DojoActor.DesktopSecretHeader, Secret);
        return client;
    }

    private static GateProposalRequest Proposal(string key, string moduleId = "requests", string draftHash = "sha256:7") =>
        new(
            ModuleId: moduleId,
            ResourceType: "support.reply",
            ResourceId: "req-7",
            Action: "send",
            Title: $"Reply ({key})",
            Summary: "Drafted by an agent.",
            DraftRef: "draft-7",
            DraftHash: draftHash,
            Preview: new GatePreview("markdown", JsonDocument.Parse("\"Hello\"").RootElement),
            ContextRefs: null,
            WorkflowId: null,
            IdempotencyKey: key);

    private static async Task<string> Submit(HttpClient client, GateProposalRequest proposal)
    {
        var response = await client.PostAsJsonAsync("/api/gate/submissions", proposal);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<GateSubmissionResponse>())!.GateItemId;
    }

    private static async Task<GateSubmissionRecord> Send(HttpClient client, string id, string decision, string? comment, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var response = await client.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest(decision, comment));
        Assert.Equal(expected, response.StatusCode);
        return expected == HttpStatusCode.OK ? (await response.Content.ReadFromJsonAsync<GateSubmissionRecord>())! : null!;
    }

    [Fact]
    public async Task DeclineSendsBackAndReopenBringsItBackForTheNextDecision()
    {
        await using var factory = CreateFactory();
        var agent = factory.CreateClient();
        var person = Person(factory);
        var id = await Submit(agent, Proposal("life-decline"));

        var declined = await Send(person, id, "decline", "Tone is off");
        Assert.Equal("declined", declined.Status);
        Assert.Equal("Tone is off", declined.DecisionComment);

        await Send(agent, id, "reopen", "Agent wants another go", HttpStatusCode.Forbidden);
        await Send(person, id, "reopen", "  ", HttpStatusCode.BadRequest);
        await Send(person, id, "approve", "Not while declined", HttpStatusCode.Conflict);

        var reopened = await Send(person, id, "reopen", "Second look after the call");
        Assert.Equal("awaiting_approval", reopened.Status);
        Assert.Null(reopened.DecidedBySubject);

        var approved = await Send(person, id, "approve", null);
        Assert.Equal("applying", approved.Status);
        var applied = await GateTestSupport.WaitForStatusAsync(person, id, "applied");
        Assert.Null(applied.EffectTarget);

        // The audit trail is the engine's transition log, with each reason and the person's name.
        Assert.Equal(
            ["submitted", "declined", "reopened", "approved", "effect_executed"],
            applied.AuditTrail.Select(a => a.Event).ToArray());
        Assert.Equal("Tone is off", applied.AuditTrail[1].Detail);
        Assert.Equal("Second look after the call", applied.AuditTrail[2].Detail);
        Assert.Equal(DojoActor.LocalPersonSubject, applied.AuditTrail[3].ActorSubject);
    }

    [Fact]
    public async Task RejectStopsAnItemAndTheSubmitterMayWithdrawWhileItWaits()
    {
        await using var factory = CreateFactory();
        var agent = factory.CreateClient();
        var person = Person(factory);

        var rejectId = await Submit(agent, Proposal("life-reject"));
        await Send(person, rejectId, "reject", null, HttpStatusCode.BadRequest);
        var rejected = await Send(person, rejectId, "reject", "Out of scope");
        Assert.Equal("rejected", rejected.Status);

        var withdrawId = await Submit(agent, Proposal("life-withdraw"));
        var withdrawn = await agent.PostAsJsonAsync($"/api/gate/submissions/{withdrawId}/withdraw", new GateWithdrawRequest("Superseded"));
        withdrawn.EnsureSuccessStatusCode();
        Assert.Equal("withdrawn", (await withdrawn.Content.ReadFromJsonAsync<GateSubmissionRecord>())!.Status);

        var again = await agent.PostAsJsonAsync($"/api/gate/submissions/{withdrawId}/withdraw", new GateWithdrawRequest(null));
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);

        // The person filed this one, so an agent may not take it back.
        var personsId = await Submit(person, Proposal("life-persons"));
        var agentWithdraw = await agent.PostAsJsonAsync($"/api/gate/submissions/{personsId}/withdraw", new GateWithdrawRequest(null));
        Assert.Equal(HttpStatusCode.Forbidden, agentWithdraw.StatusCode);
    }

    [Fact]
    public async Task AFailedChangeIsRetriedThenWaitsForThePersonToRetryIt()
    {
        await using var factory = CreateFactory();
        var attempts = 0;
        var failUntil = 3;
        factory.Services.GetRequiredService<GateService>().RegisterInProcessEffectHandler("flaky", (_, _) =>
            Task.FromResult(Interlocked.Increment(ref attempts) >= failUntil));

        var agent = factory.CreateClient();
        var person = Person(factory);
        var id = await Submit(agent, Proposal("life-flaky", moduleId: "flaky"));

        await Send(person, id, "approve", "Ship it");
        var failed = await GateTestSupport.WaitForStatusAsync(person, id, "effect_failed", "applied");
        Assert.Equal("effect_failed", failed.Status);
        Assert.Equal(2, attempts); // the first attempt and one retry
        Assert.False(string.IsNullOrWhiteSpace(failed.EffectError));
        Assert.Equal("effect_failed", failed.AuditTrail[^1].Event);

        var agentRetry = await agent.PostAsync($"/api/gate/submissions/{id}/retry-effect", null);
        Assert.Equal(HttpStatusCode.Forbidden, agentRetry.StatusCode);

        var retry = await person.PostAsync($"/api/gate/submissions/{id}/retry-effect", null);
        retry.EnsureSuccessStatusCode();
        var applied = await GateTestSupport.WaitForStatusAsync(person, id, "applied", "effect_failed");
        Assert.Equal("applied", applied.Status);
        Assert.True(applied.EffectDispatched);
        Assert.Equal("in-process:flaky", applied.EffectTarget);
        Assert.Null(applied.EffectError);
        Assert.Contains(applied.AuditTrail, a => a.Event == "effect_retry" && a.ActorSubject == DojoActor.LocalPersonSubject);
    }

    [Fact]
    public async Task TheStoreHoldsIdempotencyAcrossRestartsAndRefusesAKeyReusedForAnotherDraft()
    {
        string id;
        await using (var first = CreateFactory())
        {
            id = await Submit(first.CreateClient(), Proposal("life-idem"));
        }

        await using var second = CreateFactory();
        var agent = second.CreateClient();
        Assert.Equal(id, await Submit(agent, Proposal("life-idem")));

        var reused = await agent.PostAsJsonAsync("/api/gate/submissions", Proposal("life-idem", draftHash: "sha256:other"));
        Assert.Equal(HttpStatusCode.Conflict, reused.StatusCode);

        var noKey = await agent.PostAsJsonAsync("/api/gate/submissions", Proposal(""));
        Assert.Equal(HttpStatusCode.BadRequest, noKey.StatusCode);
    }

    [Fact]
    public async Task ListingPagesNewestFirstAndFiltersByState()
    {
        await using var factory = CreateFactory();
        var agent = factory.CreateClient();
        var person = Person(factory);
        var ids = new List<string>();
        for (var i = 0; i < 3; i++)
        {
            ids.Add(await Submit(agent, Proposal($"life-page-{i}")));
        }

        await Send(person, ids[0], "decline", "No");

        var firstPage = await agent.GetAsync("/api/gate/submissions?limit=2");
        var first = (await firstPage.Content.ReadFromJsonAsync<GateSubmissionRecord[]>())!;
        Assert.Equal([ids[2], ids[1]], first.Select(r => r.GateItemId).ToArray());
        var cursor = firstPage.Headers.GetValues("X-Dojo-Next-Cursor").Single();

        var second = await agent.GetFromJsonAsync<GateSubmissionRecord[]>($"/api/gate/submissions?limit=2&after={Uri.EscapeDataString(cursor)}");
        Assert.Equal([ids[0]], second!.Select(r => r.GateItemId).ToArray());

        var declined = await agent.GetFromJsonAsync<GateSubmissionRecord[]>("/api/gate/submissions?state=declined");
        Assert.Equal([ids[0]], declined!.Select(r => r.GateItemId).ToArray());
    }

    [Fact]
    public async Task NoDefinitionMayReachForThePlatformsEffectActivityOrStep()
    {
        await using var factory = CreateFactory();
        var person = Person(factory);
        const string sneaky = """
            {
              "entityType": "sneaky-sample",
              "version": 1,
              "metadata": { "displayName": "Sneaky", "description": "Test fixture.", "category": "Test Fixture", "tags": ["fixture"] },
              "initial": "go",
              "states": { "go": { "activity": "dojo-gate-apply-effect", "on": {} } }
            }
            """;

        var publish = await person.PostAsJsonAsync("/api/modules/workflows/v1/definitions", new { id = "sneaky-sample", kind = "Statechart", text = sneaky });
        Assert.Equal(HttpStatusCode.Forbidden, publish.StatusCode);

        var draft = await person.PostAsJsonAsync("/api/workflows/drafts", new { operation = "publish", definitionId = "sneaky-sample", kind = "Statechart", text = sneaky });
        Assert.Equal(HttpStatusCode.Forbidden, draft.StatusCode);
    }
}
