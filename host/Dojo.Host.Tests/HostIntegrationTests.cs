using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Dojo.Host.Brand;
using Dojo.Host.Events;
using Dojo.Host.Gate;
using Dojo.Host.Options;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Xunit;

namespace Dojo.Host.Tests;

public sealed class BrandBundleValidatorTests
{
    private static string RepoPath(params string[] segments)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "shell", "deployments")))
        {
            dir = dir.Parent;
        }
        Assert.NotNull(dir);
        return Path.Combine([dir!.FullName, .. segments]);
    }

    [Theory]
    [InlineData("dojo", "Dojo", "Gate", "Engineering")]
    [InlineData("support-example", "Harbor Support Desk", "Review", "Support")]
    public void RealDeploymentBundlesPassSchemaAssetsAndWcagContrast(
        string bundle,
        string expectedProduct,
        string expectedGateTerm,
        string expectedFlavor)
    {
        var result = BrandBundleValidator.ValidateFolder(RepoPath("shell", "deployments", bundle));

        Assert.True(result.IsValid, string.Join("; ", result.Issues));
        Assert.Equal(expectedProduct, result.Deployment!.ProductName);
        Assert.Equal(expectedGateTerm, result.Deployment.GateTerm);
        Assert.Equal(expectedFlavor, result.Deployment.FlavorTerm);
    }

    [Fact]
    public void RejectsBundleWithFailingWcagContrastOrMissingModuleBrand()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"dojo-brand-test-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempDir);
        try
        {
            var source = RepoPath("shell", "deployments", "support-example");
            foreach (var file in Directory.GetFiles(source))
            {
                File.Copy(file, Path.Combine(tempDir, Path.GetFileName(file)));
            }

            var brandText = File.ReadAllText(Path.Combine(tempDir, "brand.json"))
                .Replace("#0f6b66", "#d8e0e0"); // low contrast against #ffffff primary-foreground
            File.WriteAllText(Path.Combine(tempDir, "brand.json"), brandText);

            var modulesText = """
                {
                  "schemaVersion": 2,
                  "groups": [{ "id": "daily", "modules": ["home", "unbranded-module"] }],
                  "remotes": { "unbranded-module": { "remoteEntry": "/remotes/unbranded/remoteEntry.json" } }
                }
                """;
            File.WriteAllText(Path.Combine(tempDir, "modules.json"), modulesText);

            var result = BrandBundleValidator.ValidateFolder(tempDir);

            Assert.False(result.IsValid);
            Assert.Contains(result.Issues, i => i.Contains("contrast primary-foreground on primary", StringComparison.Ordinal));
            Assert.Contains(result.Issues, i => i.Contains("modules.unbranded-module", StringComparison.Ordinal));
        }
        finally
        {
            Directory.Delete(tempDir, recursive: true);
        }
    }
}

public sealed class HostIntegrationTests
{
    private static string DeploymentPath(string name)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "shell", "deployments")))
        {
            dir = dir.Parent;
        }
        return Path.Combine(dir!.FullName, "shell", "deployments", name);
    }

    private static GateProposalRequest SampleProposal(string idempotencyKey = "idem-1") =>
        new(
            ModuleId: "requests",
            ResourceType: "support.reply",
            ResourceId: "req-101",
            Action: "send",
            Title: "Reply to ticket #101",
            Summary: "Drafted refund explanation.",
            DraftRef: "draft-9",
            DraftHash: "sha256:abc123",
            Preview: new GatePreview("markdown", JsonDocument.Parse("\"We can process your refund.\"").RootElement),
            ContextRefs: ["policy/refunds.md"],
            WorkflowId: null,
            IdempotencyKey: idempotencyKey);

    [Fact]
    public async Task HealthzAndAuthMeServeValidatedDeploymentAndUserIdentity()
    {
        await using var factory = CreateFactory("support-example");
        var client = factory.CreateClient();

        var health = await client.GetFromJsonAsync<JsonElement>("/healthz");
        Assert.Equal("ok", health.GetProperty("status").GetString());
        Assert.Equal("Support", health.GetProperty("flavor").GetString());

        using var authReq = new HttpRequestMessage(HttpMethod.Get, "/api/auth/me");
        authReq.Headers.Add("X-Test-User", "alex");
        var authResp = await client.SendAsync(authReq);
        authResp.EnsureSuccessStatusCode();
        var user = await authResp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("user-alex", user.GetProperty("subject").GetString());
        Assert.Equal("Alex Rivera", user.GetProperty("displayName").GetString());
    }

    [Fact]
    public async Task GateEnforcesIdempotencyHumanOnlyApprovalAuditTrailAndSignedEffectCallback()
    {
        string? capturedBody = null;
        string? capturedSignature = null;
        const string signingSecret = "test-signing-secret";

        await using var factory = CreateFactory(
            "support-example",
            effectHandler: (req, body) =>
            {
                capturedBody = body;
                capturedSignature = req.Headers.TryGetValues("X-Dojo-Signature-256", out var vals) ? vals.FirstOrDefault() : null;
                return new HttpResponseMessage(HttpStatusCode.OK);
            },
            effectSecret: signingSecret);

        var client = factory.CreateClient();

        // Idempotent submission
        var first = await client.PostAsJsonAsync("/api/gate/submissions", SampleProposal("idem-42"));
        Assert.Equal(HttpStatusCode.Accepted, first.StatusCode);
        var firstBody = await first.Content.ReadFromJsonAsync<GateSubmissionResponse>();
        Assert.NotNull(firstBody);

        var duplicate = await client.PostAsJsonAsync("/api/gate/submissions", SampleProposal("idem-42"));
        var duplicateBody = await duplicate.Content.ReadFromJsonAsync<GateSubmissionResponse>();
        Assert.Equal(firstBody!.GateItemId, duplicateBody!.GateItemId);

        // Unauthenticated or agent approval must be refused (403)
        var anonDecision = await client.PostAsJsonAsync(
            $"/api/gate/submissions/{firstBody.GateItemId}/decide",
            new GateDecisionRequest("approve", "nope"));
        Assert.Equal(HttpStatusCode.Forbidden, anonDecision.StatusCode);

        using var agentReq = new HttpRequestMessage(HttpMethod.Post, $"/api/gate/submissions/{firstBody.GateItemId}/decide")
        {
            Content = JsonContent.Create(new GateDecisionRequest("approve", "agent attempt")),
        };
        agentReq.Headers.Add("X-Test-User", "agent-bot");
        var agentDecision = await client.SendAsync(agentReq);
        Assert.Equal(HttpStatusCode.Forbidden, agentDecision.StatusCode);

        // Named human approver succeeds, records audit trail, and triggers signed effect callback
        using var humanReq = new HttpRequestMessage(HttpMethod.Post, $"/api/gate/submissions/{firstBody.GateItemId}/decide")
        {
            Content = JsonContent.Create(new GateDecisionRequest("approve", "Verified against refund policy")),
        };
        humanReq.Headers.Add("X-Test-User", "alex");
        var humanDecision = await client.SendAsync(humanReq);
        humanDecision.EnsureSuccessStatusCode();

        var record = await humanDecision.Content.ReadFromJsonAsync<GateSubmissionRecord>();
        Assert.NotNull(record);
        Assert.Equal("applying", record!.Status);
        record = await GateTestSupport.WaitForStatusAsync(client, firstBody.GateItemId, "applied", "effect_failed");
        Assert.Equal("applied", record.Status);
        Assert.Equal("Alex Rivera", record.DecidedByName);
        Assert.True(record.EffectDispatched);
        Assert.Equal(3, record.AuditTrail.Count);

        Assert.NotNull(capturedBody);
        Assert.Equal(GateService.ComputeSignature(signingSecret, capturedBody!), capturedSignature);
    }

    [Fact]
    public async Task EventRelayHubBroadcastsGateSubmissionsToSseSubscribers()
    {
        await using var factory = CreateFactory("support-example");
        var relay = factory.Services.GetRequiredService<EventRelayHub>();
        var (subId, reader) = relay.Subscribe();
        try
        {
            var client = factory.CreateClient();
            var response = await client.PostAsJsonAsync("/api/gate/submissions", SampleProposal("idem-sse"));
            Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            var evt = await reader.ReadAsync(cts.Token);
            Assert.Equal("gate.submission.created", evt.Type);
            Assert.Equal("requests", evt.SourceModule);
            Assert.NotNull(evt.Notification);
            Assert.Contains("Review", evt.Notification!.Detail);
            Assert.DoesNotContain("Gate", evt.Notification.Detail);
        }
        finally
        {
            relay.Unsubscribe(subId);
        }
    }

    [Fact]
    public async Task ApiActivityLoggingMiddlewareLogsModuleCallsAndPropagatesCorrelationId()
    {
        var sink = new CapturingLoggerProvider();
        await using var factory = CreateFactory("dojo").WithWebHostBuilder(builder =>
        {
            builder.ConfigureLogging(logging => logging.AddProvider(sink));
        });

        var client = factory.CreateClient();
        using var req = new HttpRequestMessage(HttpMethod.Get, "/api/modules/knowledge/overview");
        req.Headers.Add("X-Correlation-Id", "corr-kb-test-42");

        var response = await client.SendAsync(req);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.TryGetValues("X-Correlation-Id", out var echoed));
        Assert.Equal("corr-kb-test-42", echoed.Single());

        var entry = Assert.Single(sink.Entries, e =>
            e.Category.Contains("ApiActivityLoggingMiddleware", StringComparison.Ordinal) &&
            e.Message.Contains("/api/modules/knowledge/overview", StringComparison.Ordinal));
        Assert.Equal(LogLevel.Information, entry.Level);
        Assert.Contains("[knowledge]", entry.Message, StringComparison.Ordinal);
        Assert.Contains("corr-kb-test-42", entry.Message, StringComparison.Ordinal);

        // Unsafe correlation headers are ignored and replaced with a safe server TraceIdentifier.
        using var badReq = new HttpRequestMessage(HttpMethod.Get, "/api/modules/knowledge/overview");
        badReq.Headers.TryAddWithoutValidation("X-Correlation-Id", "bad value with spaces!");
        var badRes = await client.SendAsync(badReq);
        Assert.Equal(HttpStatusCode.OK, badRes.StatusCode);
        Assert.True(badRes.Headers.TryGetValues("X-Correlation-Id", out var fallback));
        Assert.NotEqual("bad value with spaces!", fallback.Single());
    }

    private sealed class CapturingLoggerProvider : ILoggerProvider
    {
        public System.Collections.Concurrent.ConcurrentQueue<(string Category, LogLevel Level, string Message)> Entries { get; } = new();

        public ILogger CreateLogger(string categoryName) => new CapturingLogger(categoryName, Entries);

        public void Dispose() { }

        private sealed class CapturingLogger(
            string category,
            System.Collections.Concurrent.ConcurrentQueue<(string Category, LogLevel Level, string Message)> entries) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            {
                entries.Enqueue((category, logLevel, formatter(state, exception)));
            }
        }
    }

    private static WebApplicationFactory<Program> CreateFactory(
        string deploymentName,
        Func<HttpRequestMessage, string, HttpResponseMessage>? effectHandler = null,
        string? effectSecret = null)
    {
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Host:Shokunin:DataPath", Path.Combine(Path.GetTempPath(), $"dojo-shokunin-hosttest-{Guid.NewGuid():N}"));
            builder.ConfigureAppConfiguration((_, config) =>
            {
                var settings = new Dictionary<string, string?>
                {
                    ["Host:DeploymentPath"] = DeploymentPath(deploymentName),
                    ["Host:DeploymentsRootPath"] = Path.GetDirectoryName(DeploymentPath(deploymentName)),
                    ["Host:ValidateBrandOnStartup"] = "true",
                };
                if (effectHandler is not null)
                {
                    settings["Host:ModuleBackends:requests:TargetUrl"] = "http://requests.internal";
                    settings["Host:ModuleBackends:requests:EffectCallbackUrl"] = "http://requests.internal/internal/effects/execute";
                    settings["Host:ModuleBackends:requests:EffectSigningSecret"] = effectSecret;
                }
                config.AddInMemoryCollection(settings);
            });

            builder.ConfigureServices(services =>
            {
                services
                    .AddAuthentication("Test")
                    .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>("Test", _ => { });
                services.AddAuthorization();

                if (effectHandler is not null)
                {
                    services.AddHttpClient("GateEffectCallback")
                        .ConfigurePrimaryHttpMessageHandler(() => new StubMessageHandler(effectHandler));
                }
            });
        });
    }

    private sealed class StubMessageHandler(Func<HttpRequestMessage, string, HttpResponseMessage> handler)
        : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is not null ? await request.Content.ReadAsStringAsync(cancellationToken) : string.Empty;
            return handler(request, body);
        }
    }

    private sealed class TestAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-User", out var values))
                return Task.FromResult(AuthenticateResult.NoResult());

            var user = values.ToString();
            List<Claim> claims = user == "agent-bot"
                ? [new("sub", "agent-1"), new("name", "Support Agent"), new("actor_type", "agent")]
                : [new("sub", $"user-{user}"), new("name", "Alex Rivera"), new("email", "alex@example.test"), new("scope", "dojo.requests.read dojo.gate.approve")];

            var identity = new ClaimsIdentity(claims, "Test");
            var principal = new ClaimsPrincipal(identity);
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, "Test")));
        }
    }
}
