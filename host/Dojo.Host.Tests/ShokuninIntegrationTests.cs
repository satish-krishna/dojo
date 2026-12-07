using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Dojo.Host.Events;
using Dojo.Host.Gate;
using Dojo.Host.Shokunin;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit;
using Yarp.ReverseProxy.Configuration;

namespace Dojo.Host.Tests;

public sealed class ShokuninIntegrationTests
{
    private const string SampleStatechartJson = """
        {
          "entityType": "ticket-sample",
          "version": 1,
          "metadata": {
            "displayName": "Sample Ticket",
            "description": "Test fixture statechart for integration verification.",
            "category": "Test Fixture",
            "tags": ["fixture"]
          },
          "initial": "open",
          "states": {
            "open": {
              "on": {
                "ticket.close": [{ "to": "closed" }]
              }
            },
            "closed": {
              "terminal": true
            }
          }
        }
        """;

    private static string DeploymentPath(string name)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "shell", "deployments")))
        {
            dir = dir.Parent;
        }
        return Path.Combine(dir!.FullName, "shell", "deployments", name);
    }

    private static WebApplicationFactory<Program> CreateFactory(
        string dataPath,
        string mode = "Embedded",
        string? remoteUrl = null,
        string? persistence = null,
        string? connectionString = null)
    {
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("Host:Shokunin:Mode", mode);
            if (persistence is not null)
            {
                builder.UseSetting("Host:Shokunin:Persistence", persistence);
            }
            if (connectionString is not null)
            {
                builder.UseSetting("Host:Shokunin:ConnectionString", connectionString);
            }
            builder.UseSetting("Host:Shokunin:DataPath", dataPath);
            builder.UseSetting("Host:Gate:EffectRetryInterval", "00:00:00.200");
            builder.UseSetting("Host:Gate:EffectMaxRetries", "1");
            if (!string.IsNullOrWhiteSpace(remoteUrl))
            {
                builder.UseSetting("Host:Shokunin:RemoteUrl", remoteUrl);
                builder.UseSetting("Host:Gate:AllowInMemoryStore", "true");
            }

            builder.ConfigureAppConfiguration((_, config) =>
            {
                var settings = new Dictionary<string, string?>
                {
                    ["Host:DeploymentPath"] = DeploymentPath("dojo"),
                    ["Host:DeploymentsRootPath"] = Path.GetDirectoryName(DeploymentPath("dojo")),
                    ["Host:ValidateBrandOnStartup"] = "true",
                };
                config.AddInMemoryCollection(settings);
            });
            builder.ConfigureServices(services =>
            {
                services
                    .AddAuthentication("ShokuninTest")
                    .AddScheme<AuthenticationSchemeOptions, ShokuninTestAuthHandler>("ShokuninTest", _ => { });
            });
        });
    }

    [Fact]
    public async Task EmbeddedHostExposesWorkflowStatusAndShokuninDiscoveryEndpoints()
    {
        var dataPath = Path.Combine(Path.GetTempPath(), $"dojo-shokunin-disc-{Guid.NewGuid():N}");
        try
        {
            await using var factory = CreateFactory(dataPath);
            var client = factory.CreateClient();

            var status = await client.GetFromJsonAsync<JsonElement>("/api/workflows/status");
            Assert.Equal("embedded", status.GetProperty("mode").GetString());
            Assert.Equal("sqlite", status.GetProperty("persistence").GetString());
            Assert.Equal(dataPath, status.GetProperty("dataPath").GetString());
            var expectedDbPath = Path.Combine(dataPath, ShokuninHostSetup.DefaultSqliteFileName);
            Assert.Equal(expectedDbPath, status.GetProperty("databasePath").GetString());
            Assert.True(status.GetProperty("ready").GetBoolean());
            Assert.True(File.Exists(expectedDbPath));

            var caps = await client.GetFromJsonAsync<JsonElement>("/api/modules/workflows/v1/discovery/capabilities");
            Assert.Equal("jmespath", caps.GetProperty("statechart").GetProperty("guardLanguage").GetString());

            var steps = await client.GetFromJsonAsync<JsonElement>("/api/modules/workflows/v1/discovery/steps");
            var stepNames = steps.GetProperty("items").EnumerateArray()
                .Select(i => i.GetProperty("logicalName").GetString())
                .ToList();
            Assert.Contains("http-call", stepNames);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            if (Directory.Exists(dataPath))
            {
                Directory.Delete(dataPath, recursive: true);
            }
        }
    }

    [Fact]
    public async Task SqliteConnectionStringOverridesDataPathAndPersistsDurably()
    {
        var dataPath = Path.Combine(Path.GetTempPath(), $"dojo-shokunin-cs-{Guid.NewGuid():N}");
        var customDbPath = Path.Combine(dataPath, "custom", "workflows.db");
        try
        {
            await using var factory = CreateFactory(
                dataPath,
                connectionString: $"Data Source={customDbPath}");
            var client = factory.CreateClient();

            var status = await client.GetFromJsonAsync<JsonElement>("/api/workflows/status");
            Assert.Equal("embedded", status.GetProperty("mode").GetString());
            Assert.Equal("sqlite", status.GetProperty("persistence").GetString());
            Assert.Equal(JsonValueKind.Null, status.GetProperty("dataPath").ValueKind);
            Assert.Equal(JsonValueKind.Null, status.GetProperty("databasePath").ValueKind);
            Assert.True(File.Exists(customDbPath));
            Assert.False(File.Exists(Path.Combine(dataPath, ShokuninHostSetup.DefaultSqliteFileName)));
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            if (Directory.Exists(dataPath))
            {
                Directory.Delete(dataPath, recursive: true);
            }
        }
    }

    [Fact]
    public async Task FileSystemPersistenceRemainsSelectableWhenExplicitlyConfigured()
    {
        var dataPath = Path.Combine(Path.GetTempPath(), $"dojo-shokunin-fs-{Guid.NewGuid():N}");
        try
        {
            await using var factory = CreateFactory(dataPath, persistence: "FileSystem");
            var client = factory.CreateClient();

            var status = await client.GetFromJsonAsync<JsonElement>("/api/workflows/status");
            Assert.Equal("embedded", status.GetProperty("mode").GetString());
            Assert.Equal("filesystem", status.GetProperty("persistence").GetString());
            Assert.Equal(dataPath, status.GetProperty("dataPath").GetString());
            Assert.Equal(JsonValueKind.Null, status.GetProperty("databasePath").ValueKind);
            Assert.False(File.Exists(Path.Combine(dataPath, ShokuninHostSetup.DefaultSqliteFileName)));

            var caps = await client.GetFromJsonAsync<JsonElement>("/api/modules/workflows/v1/discovery/capabilities");
            Assert.Equal("jmespath", caps.GetProperty("statechart").GetProperty("guardLanguage").GetString());
        }
        finally
        {
            if (Directory.Exists(dataPath))
            {
                Directory.Delete(dataPath, recursive: true);
            }
        }
    }

    [Fact]
    public void UnsupportedPersistenceProviderFailsFastOnStartup()
    {
        var dataPath = Path.Combine(Path.GetTempPath(), $"dojo-shokunin-invalid-{Guid.NewGuid():N}");
        using var factory = CreateFactory(dataPath, persistence: "UnknownStore");
        var error = Assert.ThrowsAny<Exception>(() => factory.CreateClient());
        Assert.Contains("Unsupported Host:Shokunin:Persistence", error.ToString());
    }

    [Fact]
    public async Task GateSubmissionsPersistDurablyAcrossHostRestartsViaShokuninStatechart()
    {
        var dataPath = Path.Combine(Path.GetTempPath(), $"dojo-shokunin-durable-{Guid.NewGuid():N}");
        try
        {
            string gateItemId;
            await using (var firstHost = CreateFactory(dataPath))
            {
                var client = firstHost.CreateClient();
                var proposal = new GateProposalRequest(
                    ModuleId: "knowledge",
                    ResourceType: "knowledge.system",
                    ResourceId: "sys-1",
                    Action: "publish",
                    Title: "Publish sys-1",
                    Summary: "Durable restart verification",
                    DraftRef: "draft-durable-1",
                    DraftHash: "sha256:durable1",
                    Preview: new GatePreview("markdown", JsonDocument.Parse("\"Durable body\"").RootElement),
                    ContextRefs: null,
                    WorkflowId: null,
                    IdempotencyKey: "idem-durable-restart-1");

                var resp = await client.PostAsJsonAsync("/api/gate/submissions", proposal);
                Assert.Equal(HttpStatusCode.Accepted, resp.StatusCode);
                var created = await resp.Content.ReadFromJsonAsync<GateSubmissionResponse>();
                Assert.NotNull(created);
                gateItemId = created!.GateItemId;
            }

            // Start a brand-new host pointing at the same SQLite database directory.
            await using (var secondHost = CreateFactory(dataPath))
            {
                var client = secondHost.CreateClient();
                var loaded = await client.GetFromJsonAsync<GateSubmissionRecord>($"/api/gate/submissions/{gateItemId}");
                Assert.NotNull(loaded);
                Assert.Equal("awaiting_approval", loaded!.Status);
                Assert.Equal("Publish sys-1", loaded.Proposal.Title);

                // Submitting the same idempotency key after restart returns the same durable gate item.
                var dupResp = await client.PostAsJsonAsync("/api/gate/submissions", loaded.Proposal);
                var dup = await dupResp.Content.ReadFromJsonAsync<GateSubmissionResponse>();
                Assert.Equal(gateItemId, dup!.GateItemId);

                // Human approval transitions the Shokunin entity to approved.
                using var approveReq = new HttpRequestMessage(HttpMethod.Post, $"/api/gate/submissions/{gateItemId}/decide")
                {
                    Content = JsonContent.Create(new GateDecisionRequest("approve", "Looks good")),
                };
                approveReq.Headers.Add("X-Test-User", "sam");
                var approveResp = await client.SendAsync(approveReq);
                approveResp.EnsureSuccessStatusCode();
                var decided = await approveResp.Content.ReadFromJsonAsync<GateSubmissionRecord>();
                Assert.Equal("applying", decided!.Status);

                // The draft does not exist in the Knowledge Base, so the module refuses the change: after its bounded
                // retries the item waits for the person in effect_failed rather than claiming success.
                var settled = await GateTestSupport.WaitForStatusAsync(client, gateItemId, "applied", "effect_failed");
                Assert.Equal("effect_failed", settled.Status);
                Assert.False(settled.EffectDispatched);

                // Verify the underlying Shokunin entity recorded the durable transition.
                var entity = await client.GetFromJsonAsync<JsonElement>($"/api/modules/workflows/v1/entities/{gateItemId}");
                Assert.Equal("effect_failed", entity.GetProperty("state").GetString());
            }
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            if (Directory.Exists(dataPath))
            {
                Directory.Delete(dataPath, recursive: true);
            }
        }
    }

    [Fact]
    public async Task DefinitionPublishAndDeprecateFlowThroughGateAndRelayEntityTransitionsOverSse()
    {
        var dataPath = Path.Combine(Path.GetTempPath(), $"dojo-shokunin-gated-{Guid.NewGuid():N}");
        try
        {
            await using var factory = CreateFactory(dataPath);
            var client = factory.CreateClient();

            // 1. Stage a statechart publish draft without mutating live catalog.
            var stageResp = await client.PostAsJsonAsync("/api/workflows/drafts", new WorkflowDraftRequest(
                Operation: "publish",
                DefinitionId: "ticket-sample",
                Kind: "Statechart",
                Text: SampleStatechartJson,
                Version: null));
            Assert.Equal(HttpStatusCode.Created, stageResp.StatusCode);
            var draft = await stageResp.Content.ReadFromJsonAsync<WorkflowDraftResponse>();
            Assert.NotNull(draft);

            // Catalog does not contain ticket-sample before human Gate approval.
            var beforeLatest = await client.GetAsync("/api/modules/workflows/v1/definitions/ticket-sample");
            Assert.Equal(HttpStatusCode.NotFound, beforeLatest.StatusCode);

            // 2. Submit draft to Gate and approve as a named human.
            var gateSubmit = await client.PostAsJsonAsync("/api/gate/submissions", new GateProposalRequest(
                ModuleId: "statecharts",
                ResourceType: draft!.ResourceType,
                ResourceId: draft.DefinitionId,
                Action: draft.Action,
                Title: draft.Title,
                Summary: draft.Summary,
                DraftRef: draft.DraftRef,
                DraftHash: draft.DraftHash,
                Preview: draft.Preview,
                ContextRefs: null,
                WorkflowId: null,
                IdempotencyKey: $"idem-{draft.DraftRef}"));
            var gateCreated = await gateSubmit.Content.ReadFromJsonAsync<GateSubmissionResponse>();
            Assert.NotNull(gateCreated);

            using var approveReq = new HttpRequestMessage(HttpMethod.Post, $"/api/gate/submissions/{gateCreated!.GateItemId}/decide")
            {
                Content = JsonContent.Create(new GateDecisionRequest("approve", "Approved statechart")),
            };
            approveReq.Headers.Add("X-Test-User", "sam");
            var approveResp = await client.SendAsync(approveReq);
            approveResp.EnsureSuccessStatusCode();
            var decided = await GateTestSupport.WaitForStatusAsync(client, gateCreated.GateItemId, "applied", "effect_failed");
            Assert.True(decided.EffectDispatched);

            // 3. Definition is now live in Shokunin.
            var afterLatest = await client.GetFromJsonAsync<JsonElement>("/api/modules/workflows/v1/definitions/ticket-sample");
            Assert.Equal("ticket-sample", afterLatest.GetProperty("id").GetString());
            Assert.Equal(1, afterLatest.GetProperty("version").GetInt32());

            // 4. Entity creation & transition relay live events to EventRelayHub SSE.
            var relay = factory.Services.GetRequiredService<EventRelayHub>();
            var (subId, reader) = relay.Subscribe();
            try
            {
                // Engine writes belong to the person; an unidentified caller is an agent and may only read.
                var person = factory.CreateClient();
                person.DefaultRequestHeaders.Add("X-Test-User", "sam");

                var createEntityResp = await person.PostAsJsonAsync("/api/modules/workflows/v1/entities", new
                {
                    id = "tkt-1",
                    definitionId = "ticket-sample",
                    data = new { title = "Fix build" },
                });
                createEntityResp.EnsureSuccessStatusCode();

                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                var createdEvt = await reader.ReadAsync(cts.Token);
                Assert.Equal("entity.created", createdEvt.Type);

                var cmdResp = await person.PostAsJsonAsync("/api/modules/workflows/v1/entities/tkt-1/commands", new
                {
                    commandId = "cmd-close-1",
                    @event = "ticket.close",
                });
                cmdResp.EnsureSuccessStatusCode();

                var transitionEvt = await reader.ReadAsync(cts.Token);
                Assert.Equal("run.status.changed", transitionEvt.Type);
            }
            finally
            {
                relay.Unsubscribe(subId);
            }
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            if (Directory.Exists(dataPath))
            {
                Directory.Delete(dataPath, recursive: true);
            }
        }
    }

    [Fact]
    public async Task RemoteModeReportsRemoteStatusAndConfiguresYarpWorkflowsRoute()
    {
        var dataPath = Path.Combine(Path.GetTempPath(), $"dojo-shokunin-remote-{Guid.NewGuid():N}");
        await using var factory = CreateFactory(dataPath, mode: "Remote", remoteUrl: "https://shokunin.example.internal");
        var client = factory.CreateClient();

        var status = await client.GetFromJsonAsync<JsonElement>("/api/workflows/status");
        Assert.Equal("remote", status.GetProperty("mode").GetString());
        Assert.Equal("https://shokunin.example.internal", status.GetProperty("remoteUrl").GetString());
        Assert.True(status.GetProperty("ready").GetBoolean());

        var proxyConfig = factory.Services.GetRequiredService<IProxyConfigProvider>().GetConfig();
        Assert.Contains(proxyConfig.Routes, r => r.RouteId == "route-module-workflows");
        var cluster = Assert.Single(proxyConfig.Clusters, c => c.ClusterId == "module-workflows");
        Assert.Equal("https://shokunin.example.internal", cluster.Destinations!["primary"].Address);
    }

    [Fact]
    public void RemoteModeRefusesToKeepTheGateInMemoryUnlessAllowed()
    {
        var dataPath = Path.Combine(Path.GetTempPath(), $"dojo-shokunin-remote-{Guid.NewGuid():N}");
        using var factory = CreateFactory(dataPath, mode: "Remote");
        var error = Assert.ThrowsAny<Exception>(() => factory.CreateClient());
        Assert.Contains("Host:Gate:AllowInMemoryStore", error.ToString());
    }

    [Fact]
    public async Task EmbeddedShokuninEndpointsWorkAlongsideSpaFallback()
    {
        var dataPath = Path.Combine(Path.GetTempPath(), $"dojo-shokunin-spa-{Guid.NewGuid():N}");
        var shellDist = Path.Combine(Path.GetTempPath(), $"dojo-shell-dist-{Guid.NewGuid():N}");
        Directory.CreateDirectory(shellDist);
        await File.WriteAllTextAsync(Path.Combine(shellDist, "index.html"), "<!doctype html><html><body>shell</body></html>");

        try
        {
            await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            {
                builder.UseEnvironment("Testing");
                builder.UseSetting("Host:Shokunin:Mode", "Embedded");
                builder.UseSetting("Host:Shokunin:DataPath", dataPath);
                builder.UseSetting("Host:ShellDistPath", shellDist);
                builder.ConfigureAppConfiguration((_, config) =>
                {
                    config.AddInMemoryCollection(new Dictionary<string, string?>
                    {
                        ["Host:DeploymentPath"] = DeploymentPath("dojo"),
                        ["Host:DeploymentsRootPath"] = Path.GetDirectoryName(DeploymentPath("dojo")),
                        ["Host:ValidateBrandOnStartup"] = "true",
                    });
                });
            });

            var client = factory.CreateClient();

            var capsResponse = await client.GetAsync("/api/modules/workflows/v1/discovery/capabilities");
            Assert.Equal(HttpStatusCode.OK, capsResponse.StatusCode);
            Assert.Contains("application/json", capsResponse.Content.Headers.ContentType?.MediaType ?? string.Empty);

            var spaResponse = await client.GetAsync("/workflows");
            Assert.Equal(HttpStatusCode.OK, spaResponse.StatusCode);
            Assert.Contains("text/html", spaResponse.Content.Headers.ContentType?.MediaType ?? string.Empty);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            if (Directory.Exists(dataPath)) Directory.Delete(dataPath, recursive: true);
            if (Directory.Exists(shellDist)) Directory.Delete(shellDist, recursive: true);
        }
    }

    private sealed class ShokuninTestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-User", out var values))
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            var user = values.ToString();
            var claims = new List<Claim>
            {
                new("sub", $"user-{user}"),
                new("name", "Sam Operator"),
                new("email", "sam@example.test"),
            };
            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, "ShokuninTest"));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, "ShokuninTest")));
        }
    }
}
