using System.Net;
using System.Net.Http.Json;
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
/// Catalog admission, the Gate's first parent: an agent enters, changes or leaves the catalog folder only when the person
/// approves its Gate item, and the entry's statechart waits on that item and goes back where it was when it is rejected.
/// </summary>
public sealed class CatalogAdmissionTests : IDisposable
{
    private const string Secret = "desktop-secret-for-catalog-tests";

    private readonly string _dataPath = Path.Combine(Path.GetTempPath(), $"dojo-catalog-engine-{Guid.NewGuid():N}");
    private readonly string _catalogPath = Path.Combine(Path.GetTempPath(), $"dojo-catalog-{Guid.NewGuid():N}");

    public CatalogAdmissionTests()
    {
        // Start from the repository's sample catalog, as a deployment starts from its catalog repository.
        var sample = Path.Combine(RepositoryRoot().FullName, "host", "samples", "agent-catalog", "reply-drafter", "agent.json");
        Directory.CreateDirectory(Path.Combine(_catalogPath, "reply-drafter"));
        File.Copy(sample, Path.Combine(_catalogPath, "reply-drafter", "agent.json"));
    }

    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        foreach (var path in new[] { _dataPath, _catalogPath })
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

    private static CatalogEntry Entry(
        string id,
        string version,
        string summary = "Sorts new requests by urgency.",
        IReadOnlyList<CatalogSkill>? skills = null,
        IReadOnlyList<CatalogMcpServer>? servers = null) =>
        new(1, id, "Triage helper", version, summary, null, new CatalogOwner("Support desk owner", null),
            skills ?? [new CatalogSkill("triage", "example-repo/skills/triage", $"v{version}", null)],
            servers ?? [new CatalogMcpServer("tickets", "stdio", "npm:@example/tickets-mcp", "2.1.0", null, ["list_tickets", "set_priority"], ["TICKETS_TOKEN"])],
            null,
            ["support"]);

    private static CatalogMcpServer Server(string transport = "stdio", string source = "npm:@example/tickets-mcp", IReadOnlyList<string>? tools = null, IReadOnlyList<string>? env = null) =>
        new("tickets", transport, source, null, null, tools, env);

    private static readonly GateEvidence[] Evidence =
    [
        new("evals", "Triage evals, 48 of 50 passed", "https://example.com/evals/triage", "sha256:evals", null),
        new("owner-signoff", "Owner sign-off", null, "sha256:signoff", null),
    ];

    private sealed record ProposalResponse(CatalogEntryView Entry, GateSubmissionRecord GateItem);

    private static async Task<ProposalResponse> Propose(HttpClient client, string id, string action, CatalogEntry? entry, GateEvidence[]? evidence = null)
    {
        var response = await client.PostAsJsonAsync(
            $"/api/catalog/entries/{id}/proposals",
            new CatalogProposalRequest(action, entry, null) { Evidence = evidence ?? Evidence });
        Assert.True(response.StatusCode == HttpStatusCode.Accepted, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<ProposalResponse>())!;
    }

    private static async Task Decide(HttpClient person, string gateItemId, string decision, string? reason = null) =>
        (await person.PostAsJsonAsync($"/api/gate/submissions/{gateItemId}/decide", new GateDecisionRequest(decision, reason))).EnsureSuccessStatusCode();

    private static async Task<CatalogEntryView> WaitForEntry(HttpClient client, string id, string status)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(30);
        CatalogEntryView? last = null;
        while (DateTime.UtcNow < deadline)
        {
            last = await client.GetFromJsonAsync<CatalogEntryView>($"/api/catalog/entries/{id}");
            if (last?.Status == status)
            {
                return last;
            }

            await Task.Delay(100);
        }

        throw new TimeoutException($"Catalog entry {id} stayed '{last?.Status}', expected '{status}'.");
    }

    private string EntryFile(string id) => Path.Combine(_catalogPath, id, "agent.json");

    [Fact]
    public async Task AnAgentIsAdmittedUpdatedAndRetiredOnlyThroughThePersonsApproval()
    {
        await using var factory = CreateFactory();
        var (agent, person) = Clients(factory);

        // An agent proposes a new entry; nothing is written until the person approves.
        var admit = await Propose(agent, "triage-helper", "admit", Entry("triage-helper", "1.0.0"));
        Assert.Equal(CatalogAdmissionService.Proposed, admit.Entry.Status);
        var preview = admit.GateItem.Proposal.Preview.Content.GetString()!;
        Assert.Contains("**triage** from `example-repo/skills/triage` at `v1.0.0`", preview);
        Assert.Contains("**tickets** (stdio) from `npm:@example/tickets-mcp` at `2.1.0`: `list_tickets`, `set_priority`; needs `TICKETS_TOKEN`", preview);
        Assert.Equal(new[] { "example-repo/skills/triage", "npm:@example/tickets-mcp" }, admit.GateItem.Proposal.ContextRefs!.ToArray());
        Assert.Equal("admit", admit.Entry.Pending!.Action);
        Assert.Equal("catalog", admit.GateItem.Proposal.ModuleId);
        Assert.Equal("create", admit.GateItem.Proposal.Action);
        Assert.Equal(CatalogAdmissionService.EntityIdFor("triage-helper"), admit.GateItem.Proposal.ParentId);
        Assert.Empty(admit.GateItem.MissingEvidence ?? []);
        Assert.False(File.Exists(EntryFile("triage-helper")));

        // A second proposal while one waits is refused; agents cannot decide.
        var twice = await agent.PostAsJsonAsync("/api/catalog/entries/triage-helper/proposals", new CatalogProposalRequest("admit", Entry("triage-helper", "1.0.1"), null));
        Assert.Equal(HttpStatusCode.Conflict, twice.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await agent.PostAsJsonAsync($"/api/gate/submissions/{admit.GateItem.GateItemId}/decide", new GateDecisionRequest("approve", null))).StatusCode);

        await Decide(person, admit.GateItem.GateItemId, "approve");
        await GateTestSupport.WaitForStatusAsync(agent, admit.GateItem.GateItemId, GateLifecycle.Applied);
        var admitted = await WaitForEntry(agent, "triage-helper", CatalogAdmissionService.Admitted);
        Assert.Equal("1.0.0", admitted.Entry!.Version);
        Assert.Equal(CatalogEntryRules.Canonical(Entry("triage-helper", "1.0.0")), await File.ReadAllTextAsync(EntryFile("triage-helper")));

        // An optional local skills file placed inside the agent's subfolder survives updates and moves with retirement.
        var localSkillFile = Path.Combine(_catalogPath, "triage-helper", "skills", "triage.md");
        Directory.CreateDirectory(Path.GetDirectoryName(localSkillFile)!);
        await File.WriteAllTextAsync(localSkillFile, "# Local skill\n");

        // An update the person rejects leaves the catalog as it was.
        var update = await Propose(agent, "triage-helper", "update", Entry("triage-helper", "1.1.0"));
        Assert.Equal(CatalogAdmissionService.ChangePending, update.Entry.Status);
        Assert.Equal("diff", update.GateItem.Proposal.Preview.Format);
        await Decide(person, update.GateItem.GateItemId, "reject", "Not this release.");
        await WaitForEntry(agent, "triage-helper", CatalogAdmissionService.Admitted);
        Assert.Contains("\"version\": \"1.0.0\"", await File.ReadAllTextAsync(EntryFile("triage-helper")));

        // Sent back, revised by the agent, then approved: the catalog gets the revision the person approved.
        var second = await Propose(agent, "triage-helper", "update", Entry("triage-helper", "1.1.0"));
        await Decide(person, second.GateItem.GateItemId, "decline", "Say what changed in the summary.");
        var revised = await Propose(agent, "triage-helper", "update", Entry("triage-helper", "1.1.0", "Sorts new requests by urgency, now with language detection."));
        Assert.Equal(second.GateItem.GateItemId, revised.GateItem.GateItemId);
        Assert.Equal(2, revised.GateItem.Revision);
        Assert.Equal(GateLifecycle.AwaitingApproval, revised.GateItem.Status);
        await Decide(person, second.GateItem.GateItemId, "approve");
        await GateTestSupport.WaitForStatusAsync(agent, second.GateItem.GateItemId, GateLifecycle.Applied);
        var updated = await WaitForEntry(agent, "triage-helper", CatalogAdmissionService.Admitted);
        Assert.Equal("1.1.0", updated.Entry!.Version);
        Assert.Contains("language detection", updated.Entry.Summary);
        Assert.True(File.Exists(localSkillFile));

        // Retired on approval: the subfolder moves intact to retired/<id>/, and the agent can be admitted again later.
        var retire = await Propose(agent, "triage-helper", "retire", null, []);
        Assert.Equal("delete", retire.GateItem.Proposal.Action);
        await Decide(person, retire.GateItem.GateItemId, "approve");
        var retired = await WaitForEntry(agent, "triage-helper", CatalogAdmissionService.Retired);
        Assert.Equal("1.1.0", retired.Entry!.Version);
        Assert.False(File.Exists(EntryFile("triage-helper")));
        Assert.True(File.Exists(Path.Combine(_catalogPath, "retired", "triage-helper", "agent.json")));
        Assert.True(File.Exists(Path.Combine(_catalogPath, "retired", "triage-helper", "skills", "triage.md")));
        Assert.Equal(HttpStatusCode.Conflict, (await agent.PostAsJsonAsync("/api/catalog/entries/triage-helper/proposals", new CatalogProposalRequest("update", Entry("triage-helper", "1.2.0"), null))).StatusCode);
    }

    [Fact]
    public async Task AnEntryAlreadyInTheCatalogFolderIsAdoptedAndAClosedProposalCannotBeAppliedLater()
    {
        await using var factory = CreateFactory();
        var (agent, person) = Clients(factory);

        var list = await agent.GetFromJsonAsync<JsonElement>("/api/catalog/entries");
        Assert.True(list.GetProperty("available").GetBoolean());
        var listed = list.GetProperty("entries").EnumerateArray().Single();
        Assert.Equal("reply-drafter", listed.GetProperty("id").GetString());
        Assert.Equal("admitted", listed.GetProperty("status").GetString());

        Assert.Equal(HttpStatusCode.Conflict, (await agent.PostAsJsonAsync("/api/catalog/entries/reply-drafter/proposals", new CatalogProposalRequest("admit", Entry("reply-drafter", "2.0.0"), null))).StatusCode);

        // The policy holds Approve until the evals and the owner's sign-off are attached.
        var bare = await Propose(agent, "reply-drafter", "update", Entry("reply-drafter", "2.0.0"), []);
        Assert.Equal(new[] { "evals", "owner-signoff" }, bare.GateItem.MissingEvidence!.ToArray());
        Assert.Equal(HttpStatusCode.Conflict, (await person.PostAsJsonAsync($"/api/gate/submissions/{bare.GateItem.GateItemId}/decide", new GateDecisionRequest("approve", null))).StatusCode);

        // Rejected, then reopened and approved: the entry no longer waits for it, so the effect fails and nothing is written.
        var before = await File.ReadAllTextAsync(EntryFile("reply-drafter"));
        await Decide(person, bare.GateItem.GateItemId, "reject", "Missing evidence.");
        await WaitForEntry(agent, "reply-drafter", CatalogAdmissionService.Admitted);
        await Decide(person, bare.GateItem.GateItemId, "reopen", "Looking again.");
        await GateTestSupport.WaitForStatusAsync(agent, bare.GateItem.GateItemId, GateLifecycle.AwaitingApproval);
        var reopened = await agent.GetFromJsonAsync<GateSubmissionRecord>($"/api/gate/submissions/{bare.GateItem.GateItemId}");
        Assert.NotEmpty(reopened!.MissingEvidence!);
        Assert.Equal(before, await File.ReadAllTextAsync(EntryFile("reply-drafter")));
        Assert.Equal(CatalogAdmissionService.Admitted, (await agent.GetFromJsonAsync<CatalogEntryView>("/api/catalog/entries/reply-drafter"))!.Status);
    }

    [Fact]
    public async Task AStaleApprovalFailsTheEffectAndLeavesTheCatalogUnchanged()
    {
        await using var factory = CreateFactory();
        var (agent, person) = Clients(factory);

        var first = await Propose(agent, "triage-helper", "admit", Entry("triage-helper", "1.0.0"));
        await Decide(person, first.GateItem.GateItemId, "reject", "Not yet.");
        await WaitForEntry(agent, "triage-helper", CatalogAdmissionService.Unlisted);

        // A new proposal opens a new Gate item; reopening and approving the old one must not write the old draft.
        var second = await Propose(agent, "triage-helper", "admit", Entry("triage-helper", "1.0.1"));
        Assert.NotEqual(first.GateItem.GateItemId, second.GateItem.GateItemId);
        await Decide(person, first.GateItem.GateItemId, "reopen", "Wrong one.");
        await Decide(person, first.GateItem.GateItemId, "approve");
        var failed = await GateTestSupport.WaitForStatusAsync(agent, first.GateItem.GateItemId, GateLifecycle.EffectFailed);
        Assert.Contains("no longer the change", failed.EffectError);
        Assert.False(File.Exists(EntryFile("triage-helper")));
        Assert.Equal(CatalogAdmissionService.Proposed, (await agent.GetFromJsonAsync<CatalogEntryView>("/api/catalog/entries/triage-helper"))!.Status);

        await Decide(person, second.GateItem.GateItemId, "approve");
        var admitted = await WaitForEntry(agent, "triage-helper", CatalogAdmissionService.Admitted);
        Assert.Equal("1.0.1", admitted.Entry!.Version);
    }

    [Fact]
    public async Task BadProposalsAndEngineBypassesAreRefused()
    {
        await using var factory = CreateFactory();
        var (agent, person) = Clients(factory);

        Assert.Equal(HttpStatusCode.BadRequest, (await agent.PostAsJsonAsync("/api/catalog/entries/Bad_Id/proposals", new CatalogProposalRequest("admit", Entry("Bad_Id", "1.0.0"), null))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await agent.PostAsJsonAsync("/api/catalog/entries/x/proposals", new CatalogProposalRequest("admit", Entry("y", "1.0.0"), null))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await agent.PostAsJsonAsync("/api/catalog/entries/x/proposals", new CatalogProposalRequest("admit", Entry("x", "one"), null))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await agent.PostAsJsonAsync("/api/catalog/entries/x/proposals", new CatalogProposalRequest("publish", Entry("x", "1.0.0"), null))).StatusCode);

        // An agent is its skills and MCP servers: it needs at least one, each pinned to a source, tools named once, and
        // environment variables by name only.
        foreach (var bad in new[]
        {
            Entry("x", "1.0.0", skills: [], servers: []),
            Entry("x", "1.0.0", skills: [new CatalogSkill("triage", "", null, null)]),
            Entry("x", "1.0.0", skills: [new CatalogSkill("triage", "a", null, null), new CatalogSkill("triage", "b", null, null)]),
            Entry("x", "1.0.0", servers: [Server(transport: "sse")]),
            Entry("x", "1.0.0", servers: [Server(transport: "http", source: "not a url")]),
            Entry("x", "1.0.0", servers: [Server(tools: [])]),
            Entry("x", "1.0.0", servers: [Server(tools: ["a", "a"])]),
            Entry("x", "1.0.0", servers: [Server(env: ["TICKETS_TOKEN=secret"])]),
            Entry("x", "1.0.0", servers: [Server(), Server()]),
        })
        {
            var refused = await agent.PostAsJsonAsync("/api/catalog/entries/x/proposals", new CatalogProposalRequest("admit", bad, null));
            Assert.True(refused.StatusCode == HttpStatusCode.BadRequest, JsonSerializer.Serialize(bad));
        }

        // Skills alone, or one MCP server over http with all its tools, are both whole agents.
        await Propose(agent, "skills-only", "admit", Entry("skills-only", "1.0.0", servers: []));
        await Propose(agent, "server-only", "admit", Entry("server-only", "1.0.0", skills: [], servers: [Server(transport: "http", source: "https://mcp.example.com/tickets")]));

        var admit = await Propose(agent, "triage-helper", "admit", Entry("triage-helper", "1.0.0"));

        // Nobody, not even the person, moves the entry or squats its id through the engine's own API.
        var entityId = CatalogAdmissionService.EntityIdFor("triage-helper");
        Assert.Equal(HttpStatusCode.Forbidden, (await person.PostAsJsonAsync($"/api/modules/workflows/v1/entities/{entityId}/commands", new { @event = "catalog.cancel", payload = new { } })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await person.PostAsJsonAsync("/api/modules/workflows/v1/entities", new { id = CatalogAdmissionService.EntityIdFor("other"), definitionId = "anything", data = new { } })).StatusCode);
        Assert.Equal(CatalogAdmissionService.Proposed, (await agent.GetFromJsonAsync<CatalogEntryView>("/api/catalog/entries/triage-helper"))!.Status);
        Assert.Equal(GateLifecycle.AwaitingApproval, (await agent.GetFromJsonAsync<GateSubmissionRecord>($"/api/gate/submissions/{admit.GateItem.GateItemId}"))!.Status);
    }
}
