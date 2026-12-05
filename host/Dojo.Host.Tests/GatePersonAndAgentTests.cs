using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dojo.Host.Gate;
using Dojo.Host.Identity;
using Dojo.Host.Shokunin;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>
/// The single-user desktop: the person is whoever presents the desktop window's per-launch secret, and every other local
/// caller is an agent. These tests run the host's own local scheme (no test scheme) and try each way an agent could get
/// around the Gate.
/// </summary>
public sealed class GatePersonAndAgentTests : IDisposable
{
    private const string Secret = "desktop-secret-for-tests";

    private const string PlainStatechart = """
        {
          "entityType": "note-sample",
          "version": 1,
          "metadata": { "displayName": "Note", "description": "Test fixture.", "category": "Test Fixture", "tags": ["fixture"] },
          "initial": "open",
          "states": { "open": { "on": { "note.close": [{ "to": "closed" }] } }, "closed": { "terminal": true } }
        }
        """;

    private readonly string _dataPath = Path.Combine(Path.GetTempPath(), $"dojo-person-agent-{Guid.NewGuid():N}");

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

    private WebApplicationFactory<Program> CreateFactory(string environment = "Testing", string? devSubject = null) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment(environment);
            builder.UseSetting("Host:DeploymentPath", DeploymentPath());
            builder.UseSetting("Host:DeploymentsRootPath", Path.GetDirectoryName(DeploymentPath()));
            builder.UseSetting("Host:Shokunin:Mode", "Embedded");
            builder.UseSetting("Host:Shokunin:Persistence", "FileSystem");
            builder.UseSetting("Host:Shokunin:DataPath", _dataPath);
            builder.UseSetting("Host:Auth:DesktopSecret", Secret);
            if (devSubject is not null)
            {
                builder.UseSetting("Host:Auth:DevIdentity:Subject", devSubject);
            }
        });

    private static HttpClient Person(WebApplicationFactory<Program> factory)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add(DojoActor.DesktopSecretHeader, Secret);
        return client;
    }

    private static GateProposalRequest Proposal(string key) =>
        new(
            ModuleId: "requests",
            ResourceType: "support.reply",
            ResourceId: "req-7",
            Action: "send",
            Title: "Reply to request 7",
            Summary: "Drafted by an agent.",
            DraftRef: "draft-7",
            DraftHash: "sha256:7",
            Preview: new GatePreview("markdown", JsonDocument.Parse("\"Hello\"").RootElement),
            ContextRefs: null,
            WorkflowId: null,
            IdempotencyKey: key);

    private static async Task<string> SubmitAsAgent(HttpClient agent, string key)
    {
        var response = await agent.PostAsJsonAsync("/api/gate/submissions", Proposal(key));
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<GateSubmissionResponse>();
        return body!.GateItemId;
    }

    [Fact]
    public async Task AgentsProposeAndOnlyThePersonAtTheDesktopDecides()
    {
        await using var factory = CreateFactory();
        var agent = factory.CreateClient();
        var person = Person(factory);

        var id = await SubmitAsAgent(agent, "person-agent-1");

        var agentDecision = await agent.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("approve", "self"));
        Assert.Equal(HttpStatusCode.Forbidden, agentDecision.StatusCode);

        var wrongSecret = factory.CreateClient();
        wrongSecret.DefaultRequestHeaders.Add(DojoActor.DesktopSecretHeader, "guessed");
        var guessDecision = await wrongSecret.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("approve", "guess"));
        Assert.Equal(HttpStatusCode.Forbidden, guessDecision.StatusCode);

        var agentMe = (await agent.GetStringAsync("/api/auth/me")).Trim();
        Assert.True(agentMe is "" or "null", $"an agent must see no signed-in user, got '{agentMe}'");
        var me = await person.GetFromJsonAsync<JsonElement>("/api/auth/me");
        Assert.Equal(DojoActor.LocalPersonSubject, me.GetProperty("subject").GetString());

        var decision = await person.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("approve", "Looks right"));
        decision.EnsureSuccessStatusCode();
        var record = await decision.Content.ReadFromJsonAsync<GateSubmissionRecord>();
        Assert.Equal("applying", record!.Status);
        Assert.Equal(DojoActor.LocalPersonSubject, record.DecidedBySubject);
        Assert.Equal("applied", (await GateTestSupport.WaitForStatusAsync(person, id, "applied", "effect_failed")).Status);
    }

    [Fact]
    public async Task NobodyDecidesAGateItemThroughTheEnginesOwnApi()
    {
        await using var factory = CreateFactory();
        var agent = factory.CreateClient();
        var person = Person(factory);
        var id = await SubmitAsAgent(agent, "person-agent-2");

        foreach (var caller in new[] { agent, person })
        {
            var command = await caller.PostAsJsonAsync($"/api/modules/workflows/v1/entities/{id}/commands", new
            {
                commandId = $"cmd-{Guid.NewGuid():N}",
                @event = "gate.approve",
                payload = new { status = "approved", decidedByName = "Nobody" },
            });
            Assert.Equal(HttpStatusCode.Forbidden, command.StatusCode);
        }

        var created = await person.PostAsJsonAsync("/api/modules/workflows/v1/entities", new
        {
            id = "forged-gate-1",
            definitionId = ShokuninGateStore.GateDefinitionId,
            data = new { status = "approved" },
        });
        Assert.Equal(HttpStatusCode.Forbidden, created.StatusCode);

        var item = await person.GetFromJsonAsync<GateSubmissionRecord>($"/api/gate/submissions/{id}");
        Assert.Equal("awaiting_approval", item!.Status);
        Assert.Null(item.DecidedBySubject);
    }

    [Fact]
    public async Task AgentsOnlyReadTheEngineAndPlatformDefinitionsAreOffLimits()
    {
        await using var factory = CreateFactory();
        var agent = factory.CreateClient();
        var person = Person(factory);

        var read = await agent.GetAsync("/api/modules/workflows/v1/definitions");
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);

        var agentPublish = await agent.PostAsJsonAsync("/api/modules/workflows/v1/definitions", new { id = "note-sample", kind = "Statechart", text = PlainStatechart });
        Assert.Equal(HttpStatusCode.Forbidden, agentPublish.StatusCode);

        var agentCreate = await agent.PostAsJsonAsync("/api/modules/workflows/v1/entities", new { id = "n-1", definitionId = "note-sample", data = new { } });
        Assert.Equal(HttpStatusCode.Forbidden, agentCreate.StatusCode);

        var reservedId = await person.PostAsJsonAsync("/api/modules/workflows/v1/definitions", new { id = ShokuninGateStore.GateDefinitionId, kind = "Statechart", text = PlainStatechart });
        Assert.Equal(HttpStatusCode.Forbidden, reservedId.StatusCode);

        var disguised = PlainStatechart.Replace("note-sample", ShokuninGateStore.GateEntityType, StringComparison.Ordinal);
        var reservedType = await person.PostAsJsonAsync("/api/modules/workflows/v1/definitions", new { id = "innocent-name", kind = "Statechart", text = disguised });
        Assert.Equal(HttpStatusCode.Forbidden, reservedType.StatusCode);

        var deprecate = await person.DeleteAsync($"/api/modules/workflows/v1/definitions/{ShokuninGateStore.GateDefinitionId}/versions/1");
        Assert.Equal(HttpStatusCode.Forbidden, deprecate.StatusCode);

        var draft = await agent.PostAsJsonAsync("/api/workflows/drafts", new WorkflowDraftRequest("publish", ShokuninGateStore.GateDefinitionId, "Statechart", PlainStatechart, null));
        Assert.Equal(HttpStatusCode.Forbidden, draft.StatusCode);

        var personPublish = await person.PostAsJsonAsync("/api/modules/workflows/v1/definitions", new { id = "note-sample", kind = "Statechart", text = PlainStatechart });
        Assert.True(personPublish.IsSuccessStatusCode, $"person publish returned {personPublish.StatusCode}");
    }

    [Fact]
    public async Task DecliningNeedsAReason()
    {
        await using var factory = CreateFactory();
        var person = Person(factory);
        var id = await SubmitAsAgent(factory.CreateClient(), "person-agent-3");

        var bare = await person.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("decline", "  "));
        Assert.Equal(HttpStatusCode.BadRequest, bare.StatusCode);

        var reasoned = await person.PostAsJsonAsync($"/api/gate/submissions/{id}/decide", new GateDecisionRequest("decline", "Wrong tone"));
        reasoned.EnsureSuccessStatusCode();
    }

    [Fact]
    public void DesktopSecretComparesExactlyAndDevIdentityIsRefusedOutsideDevelopment()
    {
        var secret = new DesktopSecret("abc");
        Assert.True(secret.Matches("abc"));
        Assert.False(secret.Matches("abd"));
        Assert.False(secret.Matches(null));
        Assert.False(new DesktopSecret(null).Matches("abc"));

        var fromStdin = DesktopSecret.Load(
            new Options.AuthOptions { ReadDesktopSecretFromStdin = true },
            new TestEnvironment("Production"),
            new StringReader("from-stdin\n"));
        Assert.True(fromStdin.Matches("from-stdin"));

        Assert.Throws<InvalidOperationException>(() => DesktopSecret.Load(
            new Options.AuthOptions { ReadDesktopSecretFromStdin = true },
            new TestEnvironment("Production"),
            new StringReader(string.Empty)));

        Assert.Throws<InvalidOperationException>(() => DesktopSecret.Load(
            new Options.AuthOptions { DevIdentity = new Options.DevIdentityOptions { Subject = "dev" } },
            new TestEnvironment("Production"),
            new StringReader(string.Empty)));
    }

    [Fact]
    public async Task DevIdentityStandsInForThePersonOnlyInDevelopment()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("Host:DeploymentPath", DeploymentPath());
            builder.UseSetting("Host:DeploymentsRootPath", Path.GetDirectoryName(DeploymentPath()));
            builder.UseSetting("Host:Shokunin:DataPath", _dataPath);
            builder.UseSetting("Host:Auth:DevIdentity:Subject", "user:dev");
            builder.UseSetting("Host:Auth:DevIdentity:Name", "Dev Person");
        });
        var me = await factory.CreateClient().GetFromJsonAsync<JsonElement>("/api/auth/me");
        Assert.Equal("user:dev", me.GetProperty("subject").GetString());
    }

    private sealed class TestEnvironment(string name) : Microsoft.Extensions.Hosting.IHostEnvironment
    {
        public string EnvironmentName { get; set; } = name;
        public string ApplicationName { get; set; } = "Dojo.Host.Tests";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } =
            new Microsoft.Extensions.FileProviders.NullFileProvider();
    }
}
