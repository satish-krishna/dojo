using System.Security.Claims;
using System.Text.Json;
using Dojo.Host.Brand;
using Dojo.Host.Events;
using Dojo.Host.Gate;
using Dojo.Host.Options;
using Dojo.Host.Proxy;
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
builder.Services.AddSingleton<EventRelayHub>();
builder.Services.AddSingleton<GateService>();
builder.Services.AddHttpClient("GateEffectCallback");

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

var app = builder.Build();

// Fail fast at startup if the active deployment bundle fails schema, asset, or WCAG AA contrast checks.
var validatedDeployment = app.Services.GetRequiredService<ValidatedDeployment>();
var hostOptions = app.Services.GetRequiredService<IOptions<DojoHostOptions>>().Value;

if (app.Services.GetService<Microsoft.AspNetCore.Authentication.IAuthenticationSchemeProvider>() is not null)
{
    app.UseAuthentication();
    app.UseAuthorization();
}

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
    if (http.User.Identity?.IsAuthenticated != true)
        return Results.Ok<object?>(null);

    var subject = http.User.FindFirstValue("sub") ?? http.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? http.User.Identity.Name ?? string.Empty;
    var displayName = http.User.FindFirstValue("name") ?? http.User.Identity.Name ?? subject;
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

app.MapPost("/api/gate/submissions", (GateProposalRequest proposal, HttpContext http, GateService gate) =>
{
    var subject = http.User.FindFirstValue("sub") ?? http.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous";
    var name = http.User.FindFirstValue("name") ?? http.User.Identity?.Name ?? "Anonymous";
    var response = gate.Submit(proposal, subject, name);
    return Results.Accepted($"/api/gate/submissions/{response.GateItemId}", response);
});

app.MapGet("/api/gate/submissions", (GateService gate) => Results.Ok(gate.List()));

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
    CancellationToken ct) =>
{
    var isAuthenticated = http.User.Identity?.IsAuthenticated == true;
    var actorType = http.User.FindFirstValue("actor_type");
    var isHuman = isAuthenticated && !string.Equals(actorType, "agent", StringComparison.OrdinalIgnoreCase);

    var subject = http.User.FindFirstValue("sub") ?? http.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? string.Empty;
    var name = http.User.FindFirstValue("name") ?? http.User.Identity?.Name ?? subject;

    var (record, error, statusCode) = await gate.DecideAsync(gateItemId, request, subject, name, isHuman, ct);
    return error is not null
        ? Results.Problem(title: error, statusCode: statusCode)
        : Results.Ok(record);
});

app.MapReverseProxy();

app.Run();

public partial class Program;
