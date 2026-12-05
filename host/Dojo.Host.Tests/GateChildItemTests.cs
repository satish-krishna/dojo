using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dojo.Host.Gate;
using Dojo.Host.Identity;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>
/// A Gate item filed as the child of an engine entity, so the entity's statechart waits for the person: the repository's
/// sample parent statechart moves on once its Gate child is applied and stops when one is rejected.
/// </summary>
public sealed class GateChildItemTests : IDisposable
{
    private const string Secret = "desktop-secret-for-child-tests";

    private readonly string _dataPath = Path.Combine(Path.GetTempPath(), $"dojo-gate-children-{Guid.NewGuid():N}");

    public void Dispose()
    {
        if (Directory.Exists(_dataPath))
        {
            Directory.Delete(_dataPath, recursive: true);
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
            var deployment = Path.Combine(RepositoryRoot().FullName, "shell", "deployments", "dojo");
            builder.UseEnvironment("Testing");
            builder.UseSetting("Host:DeploymentPath", deployment);
            builder.UseSetting("Host:DeploymentsRootPath", Path.GetDirectoryName(deployment));
            builder.UseSetting("Host:Shokunin:Mode", "Embedded");
            builder.UseSetting("Host:Shokunin:Persistence", "FileSystem");
            builder.UseSetting("Host:Shokunin:DataPath", _dataPath);
            builder.UseSetting("Host:Auth:DesktopSecret", Secret);
        });

    private static GateProposalRequest Proposal(string key, string? parentId) =>
        new(
            ModuleId: "requests",
            ResourceType: "support.reply",
            ResourceId: "req-11",
            Action: "send",
            Title: "Reply to request 11",
            Summary: "Drafted by an agent.",
            DraftRef: "draft-11",
            DraftHash: "sha256:11",
            Preview: new GatePreview("markdown", JsonDocument.Parse("\"Hello\"").RootElement),
            ContextRefs: null,
            WorkflowId: null,
            IdempotencyKey: key)
        {
            ParentId = parentId,
        };

    private static async Task<string> WaitForEntityState(HttpClient client, string id, string state)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(30);
        string? last = null;
        while (DateTime.UtcNow < deadline)
        {
            var entity = await client.GetFromJsonAsync<JsonElement>($"/api/modules/workflows/v1/entities/{id}");
            last = entity.GetProperty("state").GetString();
            if (last == state)
            {
                return last;
            }

            await Task.Delay(100);
        }

        throw new TimeoutException($"Entity {id} stayed '{last}', expected '{state}'.");
    }

    [Fact]
    public async Task AParentStatechartWaitsForItsGateChildAndMovesOnOnlyOnceItIsApplied()
    {
        await using var factory = CreateFactory();
        var agent = factory.CreateClient();
        var person = factory.CreateClient();
        person.DefaultRequestHeaders.Add(DojoActor.DesktopSecretHeader, Secret);

        var sample = await File.ReadAllTextAsync(Path.Combine(RepositoryRoot().FullName, "host", "samples", "gated-request.sample.statechart.json"));
        (await person.PostAsJsonAsync("/api/modules/workflows/v1/definitions", new { id = "gated-request-sample", kind = "Statechart", text = sample })).EnsureSuccessStatusCode();
        foreach (var id in new[] { "request-a", "request-b" })
        {
            (await person.PostAsJsonAsync("/api/modules/workflows/v1/entities", new { id, definitionId = "gated-request-sample", data = new { } })).EnsureSuccessStatusCode();
        }

        // An agent files the Gate items as children of the requests.
        var a = await agent.PostAsJsonAsync("/api/gate/submissions", Proposal("child-a", "request-a"));
        Assert.Equal(HttpStatusCode.Accepted, a.StatusCode);
        var aId = (await a.Content.ReadFromJsonAsync<GateSubmissionResponse>())!.GateItemId;
        var b = await agent.PostAsJsonAsync("/api/gate/submissions", Proposal("child-b", "request-b"));
        var bId = (await b.Content.ReadFromJsonAsync<GateSubmissionResponse>())!.GateItemId;

        var children = await agent.GetFromJsonAsync<GateSubmissionRecord[]>("/api/gate/submissions?parentId=request-a");
        Assert.Equal([aId], children!.Select(c => c.GateItemId).ToArray());
        Assert.Equal("request-a", children![0].Proposal.ParentId);

        // The same key under another entity is a different proposal.
        Assert.Equal(HttpStatusCode.Conflict, (await agent.PostAsJsonAsync("/api/gate/submissions", Proposal("child-a", "request-b"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await agent.PostAsJsonAsync("/api/gate/submissions", Proposal("child-x", "no-such-entity"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await agent.PostAsJsonAsync("/api/gate/submissions", Proposal("child-y", aId))).StatusCode);

        // Waiting on the Gate does not move the request.
        await Task.Delay(300);
        Assert.Equal("waiting_for_gate", await WaitForEntityState(agent, "request-a", "waiting_for_gate"));

        (await person.PostAsJsonAsync($"/api/gate/submissions/{aId}/decide", new GateDecisionRequest("approve", null))).EnsureSuccessStatusCode();
        (await person.PostAsJsonAsync($"/api/gate/submissions/{bId}/decide", new GateDecisionRequest("reject", "Not this one"))).EnsureSuccessStatusCode();

        Assert.Equal("approved", await WaitForEntityState(agent, "request-a", "approved"));
        Assert.Equal("stopped", await WaitForEntityState(agent, "request-b", "stopped"));
        Assert.Equal("applied", (await GateTestSupport.WaitForStatusAsync(agent, aId, "applied")).Status);
    }
}
