using System.Security.Claims;
using System.Text.Json;
using Dojo.Host.AgentRuns;
using Dojo.Host.Brand;
using Dojo.Host.Catalog;
using Dojo.Host.Changes;
using Dojo.Host.Events;
using Dojo.Host.Gate;
using Dojo.Host.Identity;
using Dojo.Host.Knowledge;
using Dojo.Host.Logging;
using Dojo.Host.Options;
using Dojo.Host.Proxy;
using Dojo.Host.Shokunin;
using Kata.Workflows;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Options;
using Yarp.ReverseProxy.Configuration;

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<DojoHostOptions>(builder.Configuration.GetSection(DojoHostOptions.SectionName));

builder.Services.AddSingleton<ValidatedDeployment>(sp =>
{
    var env = sp.GetRequiredService<IHostEnvironment>();
    var options = sp.GetRequiredService<IOptions<DojoHostOptions>>().Value;
    var deploymentPath = Path.IsPathRooted(options.DeploymentPath)
        ? options.DeploymentPath
        : Path.GetFullPath(Path.Combine(env.ContentRootPath, options.DeploymentPath));

    var validation = BrandBundleValidator.ValidateFolder(deploymentPath);
    if (options.ValidateBrandOnStartup && !validation.IsValid)
    {
        var details = string.Join(Environment.NewLine, validation.Issues.Select(i => $"  - {i}"));
        throw new InvalidOperationException(
            $"Refusing to start: deployment bundle at '{deploymentPath}' failed validation:{Environment.NewLine}{details}");
    }

    return validation.Deployment
        ?? new ValidatedDeployment(deploymentPath, "Unvalidated", "Unvalidated", "Gate", "Run", "Approver", "Default", [], new Dictionary<string, string>());
});
builder.Services.AddSingleton<DesktopSecret>(sp => DesktopSecret.Load(
    sp.GetRequiredService<IOptions<DojoHostOptions>>().Value.Auth,
    sp.GetRequiredService<IHostEnvironment>(),
    Console.In));
builder.Services.AddSingleton<EventRelayHub>();
builder.Services.AddSingleton<GateEffectExecutor>();
builder.Services.AddSingleton(sp => GatePolicy.Load(
    sp.GetRequiredService<IOptions<DojoHostOptions>>().Value.Gate.PolicyPath,
    sp.GetRequiredService<IHostEnvironment>().ContentRootPath));
builder.Services.AddSingleton<GateService>();
builder.Services.AddSingleton<CatalogAdmissionService>();
builder.Services.AddSingleton<CatalogUpstreamReader>();
builder.Services.AddSingleton<CatalogUpstreamService>();
builder.Services.AddHttpClient(CatalogUpstreamReader.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(60));
builder.Services.AddSingleton<IKnowledgeDistributionProvider, SharedFolderDistributionProvider>();
builder.Services.AddSingleton<IKnowledgeDistributionProvider, GitHubReleaseDistributionProvider>();
builder.Services.AddSingleton<IKnowledgeDistributionProvider, ConfluenceAttachmentDistributionProvider>();
builder.Services.AddSingleton<IKnowledgeDistributionProvider, SharePointLinkDistributionProvider>();
builder.Services.AddSingleton<IKnowledgeDistributionProvider, HttpIndexDistributionProvider>();
builder.Services.AddSingleton<RepositorySource>();
builder.Services.AddSingleton<IKnowledgeDistributionProvider, RepositoryDistributionProvider>();
builder.Services.AddSingleton<KnowledgeDistributionRegistry>();
builder.Services.AddSingleton<KnowledgeService>();
builder.Services.AddSingleton<ChangesRepositoryService>();
builder.Services.AddSingleton<JiraSettingsService>();
builder.Services.AddHttpClient("GateEffectCallback");

// Kata runs (internal execution backend for Hoshin SDLC runs): Kata.Workflows ships the kata binary for this platform;
// `Kata:BinaryPath` names another one, `Kata:Workdir` an optional base folder.
builder.Services.AddKataWorkflows();
builder.Services.AddSingleton<AgentRunTable>();

builder.AddDojoShokunin();

builder.Services.AddSingleton<IProxyConfigProvider, ModuleProxyConfigProvider>();
builder.Services
    .AddReverseProxy()
    .AddTransforms(ModuleProxyConfigProvider.ConfigureRequestTransforms);

var startupAuth = builder.Configuration.GetSection(DojoHostOptions.SectionName).Get<DojoHostOptions>()?.Auth;
if (!string.IsNullOrWhiteSpace(startupAuth?.Authority) && !string.IsNullOrWhiteSpace(startupAuth.ClientId))
{
    builder.Services
        .AddAuthentication(options =>
        {
            options.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
            options.DefaultChallengeScheme = OpenIdConnectDefaults.AuthenticationScheme;
        })
        .AddCookie(options =>
        {
            options.Cookie.HttpOnly = true;
            options.Cookie.SameSite = SameSiteMode.Lax;
        })
        .AddOpenIdConnect(options =>
        {
            options.Authority = startupAuth.Authority;
            options.ClientId = startupAuth.ClientId;
            options.ClientSecret = startupAuth.ClientSecret;
            options.RequireHttpsMetadata = startupAuth.RequireHttpsMetadata;
            options.ResponseType = "code";
            options.SaveTokens = true;
        });
    builder.Services.AddAuthorization();
}
else
{
    // Without an identity provider (the single-user desktop and local development), the local scheme decides who is
    // calling: the desktop window's per-launch secret makes the caller the person, anyone else is an agent.
    builder.Services
        .AddAuthentication(LocalActorAuthenticationHandler.SchemeName)
        .AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, LocalActorAuthenticationHandler>(
            LocalActorAuthenticationHandler.SchemeName,
            _ => { });
}

var app = builder.Build();

// Fail fast at startup if the active deployment bundle fails schema, asset, or WCAG AA contrast checks.
var validatedDeployment = app.Services.GetRequiredService<ValidatedDeployment>();
var hostOptions = app.Services.GetRequiredService<IOptions<DojoHostOptions>>().Value;

// Read the desktop secret (and refuse a dev identity outside Development) before serving any request.
app.Services.GetRequiredService<DesktopSecret>();
app.Services.GetRequiredService<GatePolicy>(); // an invalid policy stops the host at start-up, not at the first approval

await app.InitializeDojoShokuninAsync();

if (app.Services.GetService<Microsoft.AspNetCore.Authentication.IAuthenticationSchemeProvider>() is not null)
{
    app.UseAuthentication();
    app.UseAuthorization();
}

app.UseMiddleware<ApiActivityLoggingMiddleware>();

if (Directory.Exists(validatedDeployment.FolderPath))
{
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(validatedDeployment.FolderPath),
        RequestPath = "/deployment",
    });
}

if (!string.IsNullOrWhiteSpace(hostOptions.DeploymentsRootPath))
{
    var previewRoot = Path.IsPathRooted(hostOptions.DeploymentsRootPath)
        ? hostOptions.DeploymentsRootPath
        : Path.GetFullPath(Path.Combine(app.Environment.ContentRootPath, hostOptions.DeploymentsRootPath));
    if (Directory.Exists(previewRoot))
    {
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = new PhysicalFileProvider(previewRoot),
            RequestPath = "/deployments",
        });
    }
}

if (!string.IsNullOrWhiteSpace(hostOptions.ShellDistPath))
{
    var distPath = Path.IsPathRooted(hostOptions.ShellDistPath)
        ? hostOptions.ShellDistPath
        : Path.GetFullPath(Path.Combine(app.Environment.ContentRootPath, hostOptions.ShellDistPath));
    if (Directory.Exists(distPath))
    {
        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = new PhysicalFileProvider(distPath) });
        app.UseStaticFiles(new StaticFileOptions { FileProvider = new PhysicalFileProvider(distPath) });
    }
}

app.MapGet("/healthz", (ValidatedDeployment deployment) => Results.Ok(new
{
    status = "ok",
    flavor = deployment.FlavorTerm,
    modules = deployment.EnabledModules,
}));

app.MapGet("/api/auth/me", (HttpContext http) =>
{
    // Only the person is "signed in" for the shell; an agent caller sees no user.
    if (!DojoActor.IsPerson(http.User))
        return Results.Ok<object?>(null);

    var subject = http.User.FindFirstValue("sub") ?? http.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? http.User.Identity?.Name ?? string.Empty;
    var displayName = http.User.FindFirstValue("name") ?? http.User.Identity?.Name ?? subject;
    var email = http.User.FindFirstValue("email") ?? http.User.FindFirstValue(ClaimTypes.Email) ?? string.Empty;
    var scopes = http.User.FindAll("scope")
        .SelectMany(c => c.Value.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        .Distinct(StringComparer.Ordinal)
        .ToArray();

    return Results.Ok(new { subject, displayName, email, scopes });
});

var sseJsonOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web);

app.MapGet("/api/events", async (HttpContext http, EventRelayHub relay, CancellationToken ct) =>
{
    http.Response.Headers.ContentType = "text/event-stream";
    http.Response.Headers.CacheControl = "no-cache";
    http.Response.Headers["X-Accel-Buffering"] = "no";

    var (subId, reader) = relay.Subscribe();
    try
    {
        await http.Response.WriteAsync(": connected\n\n", ct);
        await http.Response.Body.FlushAsync(ct);

        await foreach (var evt in reader.ReadAllAsync(ct))
        {
            var payload = JsonSerializer.Serialize(evt, sseJsonOptions);
            await http.Response.WriteAsync($"data: {payload}\n\n", ct);
            await http.Response.Body.FlushAsync(ct);
        }
    }
    catch (OperationCanceledException)
    {
        // Client disconnected cleanly.
    }
    finally
    {
        relay.Unsubscribe(subId);
    }
});

static GateActor GateActorOf(HttpContext http)
{
    var subject = http.User.FindFirstValue("sub") ?? http.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous";
    var name = http.User.FindFirstValue("name") ?? http.User.Identity?.Name ?? subject;
    return new GateActor(subject, name, DojoActor.IsPerson(http.User));
}

static IResult GateResult(GateOutcome outcome) =>
    outcome.Error is not null
        ? Results.Problem(title: outcome.Error, statusCode: outcome.StatusCode)
        : Results.Ok(outcome.Record);

app.MapPost("/api/gate/submissions", async (GateProposalRequest proposal, HttpContext http, GateService gate, CancellationToken ct) =>
{
    var actor = GateActorOf(http);
    var outcome = await gate.SubmitAsync(proposal, actor.Subject, actor.Name, ct);
    if (outcome.Error is not null || outcome.Record is null)
    {
        return Results.Problem(title: outcome.Error, statusCode: outcome.StatusCode);
    }

    var record = outcome.Record;
    return Results.Accepted(
        $"/api/gate/submissions/{record.GateItemId}",
        new GateSubmissionResponse(record.GateItemId, record.Status, record.SubmittedAt));
});

app.MapGet("/api/gate/submissions", async (string? state, int? limit, string? after, string? parentId, HttpContext http, GateService gate, CancellationToken ct) =>
{
    var page = await gate.ListAsync(GateListQuery.Create(state, limit, after, parentId), ct);
    if (page.Next is not null)
    {
        http.Response.Headers["X-Dojo-Next-Cursor"] = page.Next;
    }

    return Results.Ok(page.Items);
});

app.MapGet("/api/gate/submissions/{gateItemId}", (string gateItemId, GateService gate) =>
{
    var record = gate.Find(gateItemId);
    return record is null ? Results.NotFound() : Results.Ok(record);
});

app.MapPost("/api/gate/submissions/{gateItemId}/decide", async (
    string gateItemId,
    GateDecisionRequest request,
    HttpContext http,
    GateService gate,
    CancellationToken ct) => GateResult(await gate.DecideAsync(gateItemId, request, GateActorOf(http), ct)));

app.MapPost("/api/gate/submissions/{gateItemId}/withdraw", async (
    string gateItemId,
    GateWithdrawRequest? request,
    HttpContext http,
    GateService gate,
    CancellationToken ct) => GateResult(await gate.WithdrawAsync(gateItemId, request?.Reason, GateActorOf(http), ct)));

app.MapPost("/api/gate/submissions/{gateItemId}/revise", async (
    string gateItemId,
    GateRevisionRequest request,
    HttpContext http,
    GateService gate,
    CancellationToken ct) => GateResult(await gate.ReviseAsync(gateItemId, request, GateActorOf(http), ct)));

app.MapPost("/api/gate/submissions/{gateItemId}/retry-effect", async (
    string gateItemId,
    HttpContext http,
    GateService gate,
    CancellationToken ct) => GateResult(await gate.RetryEffectAsync(gateItemId, GateActorOf(http), ct)));

// Agent catalog: reads, and admission through the Gate (the catalog entry's statechart waits on its Gate child).
if (!hostOptions.ModuleBackends.ContainsKey(CatalogAdmissionService.ModuleId))
{
    var catalogAdmission = app.Services.GetRequiredService<CatalogAdmissionService>();
    app.Services.GetRequiredService<GateService>().RegisterInProcessEffectHandler(
        CatalogAdmissionService.ModuleId,
        catalogAdmission.ApplyApprovedEffectAsync);

    app.MapGet("/api/catalog/entries", async (CatalogAdmissionService catalog, CancellationToken ct) =>
        Results.Ok(new { available = catalog.Unavailable is null, reason = catalog.Unavailable, entries = await catalog.ListAsync(ct) }));

    app.MapGet("/api/catalog/entries/{entryId}", async (string entryId, CatalogAdmissionService catalog, CancellationToken ct) =>
        await catalog.GetAsync(entryId, ct) is { } view ? Results.Ok(view) : Results.NotFound());

    app.MapPost("/api/catalog/entries/{entryId}/proposals", async (
        string entryId,
        CatalogProposalRequest request,
        HttpContext http,
        CatalogAdmissionService catalog,
        CancellationToken ct) =>
    {
        var outcome = await catalog.ProposeAsync(entryId, request, GateActorOf(http), ct);
        return outcome.Error is not null
            ? Results.Problem(title: outcome.Error, statusCode: outcome.StatusCode)
            : Results.Accepted($"/api/gate/submissions/{outcome.GateItem!.GateItemId}", new { entry = outcome.Entry, gateItem = outcome.GateItem });
    });

    // The catalog's upstream: where pulls read from (only the person sets it), a check of what differs, and a pull that
    // copies each difference straight into the catalog: the person trusts the upstream's own review. Each pull is kept in
    // the agent's history with the file's link and hash.
    app.MapGet("/api/catalog/upstream", (CatalogUpstreamService upstream) =>
        Results.Ok(new { config = upstream.ReadConfig() }));

    app.MapPut("/api/catalog/upstream", (CatalogUpstreamConfig config, HttpContext http, CatalogUpstreamService upstream) =>
        UpstreamResult(upstream.SaveConfig(config, GateActorOf(http))));

    app.MapPost("/api/catalog/upstream/check", async (CatalogUpstreamService upstream, CancellationToken ct) =>
        UpstreamResult(await upstream.CheckAsync(ct)));

    app.MapPost("/api/catalog/upstream/pull", async (HttpContext http, CatalogUpstreamService upstream, CancellationToken ct) =>
        UpstreamResult(await upstream.PullAsync(GateActorOf(http), ct)));

    static IResult UpstreamResult<T>(CatalogUpstreamOutcome<T> outcome) =>
        outcome.Error is not null ? Results.Problem(title: outcome.Error, statusCode: outcome.StatusCode) : Results.Ok(outcome.Value);
}

// Built-in Knowledge Base module API (deferred to YARP if an external backend is configured for "knowledge").
if (!hostOptions.ModuleBackends.ContainsKey("knowledge"))
{
    var knowledgeGate = app.Services.GetRequiredService<GateService>();
    var knowledgeSvc = app.Services.GetRequiredService<KnowledgeService>();
    knowledgeGate.RegisterInProcessEffectHandler("knowledge", (payload, _) =>
    {
        var (applied, _) = knowledgeSvc.ApplyApprovedEffect(payload);
        return Task.FromResult(applied);
    });

    static string ResolveUserSubject(HttpContext http) =>
        http.User.FindFirstValue("sub")
        ?? http.User.FindFirstValue(ClaimTypes.NameIdentifier)
        ?? http.User.Identity?.Name
        ?? "anonymous";

    var kb = app.MapGroup("/api/modules/knowledge");

    kb.MapGet("/overview", (HttpContext http, KnowledgeService svc) =>
        Results.Ok(svc.GetOverview(ResolveUserSubject(http))));

    kb.MapGet("/systems/{systemId}", (string systemId, string? version, HttpContext http, KnowledgeService svc) =>
    {
        var detail = svc.GetSystem(systemId, version, ResolveUserSubject(http));
        return detail is null ? Results.NotFound() : Results.Ok(detail);
    });

    kb.MapGet("/systems/{systemId}/diff", (string systemId, string? from, string? to, KnowledgeService svc) =>
    {
        var diff = svc.DiffVersions(systemId, from, to);
        return diff is null ? Results.NotFound() : Results.Ok(diff);
    });

    kb.MapGet("/systems/{systemId}/screenshots/{fileName}", (string systemId, string fileName, string? version, KnowledgeService svc) =>
    {
        var shot = svc.GetScreenshot(systemId, fileName, version);
        return shot is null ? Results.NotFound() : Results.File(shot.Value.Bytes, shot.Value.ContentType);
    });

    kb.MapGet("/search", (string? q, string? systems, KnowledgeService svc) =>
    {
        var filter = string.IsNullOrWhiteSpace(systems)
            ? null
            : systems.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return Results.Ok(svc.Search(q ?? string.Empty, filter));
    });

    kb.MapGet("/landscape", (string? systems, KnowledgeService svc) =>
    {
        var filter = string.IsNullOrWhiteSpace(systems)
            ? null
            : systems.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return Results.Ok(svc.GetLandscape(filter));
    });

    kb.MapPost("/freshness", (KnowledgeFreshnessRequest request, KnowledgeService svc) =>
        Results.Ok(svc.CheckFreshness(request)));

    kb.MapPost("/bundles/download", (KnowledgeBundleRequest request, HttpContext http, KnowledgeService svc) =>
    {
        var baseUrl = $"{http.Request.Scheme}://{http.Request.Host}";
        var bundle = svc.BuildDownloadBundle(request, ResolveUserSubject(http), baseUrl);
        return bundle is null
            ? Results.Problem(title: "No valid systems were selected for download.", statusCode: 400)
            : Results.File(bundle.Value.ZipBytes, "application/zip", bundle.Value.FileName);
    });

    kb.MapPost("/workspaces", (KnowledgeWorkspaceCreateRequest request, KnowledgeService svc) =>
    {
        if (string.IsNullOrWhiteSpace(request.Name) || request.SystemIds.Count == 0)
            return Results.Problem(title: "Workspace name and at least one system are required.", statusCode: 400);
        return Results.Created($"/api/modules/knowledge/workspaces", svc.SaveWorkspace(request));
    });

    kb.MapPost("/drafts", (KnowledgeDraftRequest request, KnowledgeService svc) =>
    {
        var (draft, error) = svc.CreateDraft(request);
        return error is not null
            ? Results.Problem(title: error, statusCode: 400)
            : Results.Created($"/api/modules/knowledge/drafts/{draft!.DraftRef}", draft);
    });

    kb.MapPost("/sources", (KnowledgeRegisterSourceRequest request, KnowledgeService svc) =>
    {
        var (summary, error) = svc.RegisterRuntimeSource(request);
        return error is not null
            ? Results.Problem(title: error, statusCode: 400)
            : Results.Created($"/api/modules/knowledge/systems/{summary!.SystemId}", summary);
    });

    kb.MapPut("/systems/{systemId}/distribution", (string systemId, KnowledgeDistributionConfig config, KnowledgeService svc) =>
    {
        var (updated, error) = svc.UpdateSystemDistribution(systemId, config);
        return error is not null
            ? Results.Problem(title: error, statusCode: 400)
            : Results.Ok(updated);
    });

    kb.MapPost("/check-upstream", async (string? systemId, KnowledgeService svc, CancellationToken ct) =>
    {
        if (!string.IsNullOrWhiteSpace(systemId))
            return Results.Ok(new[] { await svc.CheckUpstreamAsync(systemId.Trim(), ct) });
        return Results.Ok(await svc.CheckAllUpstreamAsync(ct));
    });

    kb.MapPost("/systems/{systemId}/pull-upstream", async (string systemId, KnowledgeService svc, CancellationToken ct) =>
    {
        var (result, error) = await svc.PullUpstreamAsync(systemId, ct);
        return error is not null
            ? Results.Problem(title: error, statusCode: 400)
            : Results.Ok(result);
    });

    kb.MapPost("/internal/effects/execute", (GateEffectCallbackPayload payload, KnowledgeService svc) =>
    {
        var (applied, error) = svc.ApplyApprovedEffect(payload);
        return applied ? Results.Ok(new { applied = true }) : Results.Problem(title: error ?? "Effect failed", statusCode: 400);
    });
}

app.MapAgentRuns();
app.MapChanges();

app.MapDojoShokunin();

app.MapReverseProxy();

// SPA fallback for client-side routes when serving the built Angular shell from Dojo.Host.
if (!string.IsNullOrWhiteSpace(hostOptions.ShellDistPath))
{
    var distPath = Path.IsPathRooted(hostOptions.ShellDistPath)
        ? hostOptions.ShellDistPath
        : Path.GetFullPath(Path.Combine(app.Environment.ContentRootPath, hostOptions.ShellDistPath));
    var indexFile = Path.Combine(distPath, "index.html");
    if (File.Exists(indexFile))
    {
        app.MapFallback(async context =>
        {
            if (context.Request.Path.StartsWithSegments("/api"))
            {
                context.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }
            context.Response.ContentType = "text/html; charset=utf-8";
            await context.Response.SendFileAsync(indexFile);
        });
    }
}

app.Run();

public partial class Program;
