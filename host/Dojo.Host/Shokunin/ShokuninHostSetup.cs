using System.Security.Claims;
using Dojo.Host.Gate;
using Dojo.Host.Identity;
using Dojo.Host.Options;
using Flurl.Http;
using Kata.Workflows;
using Microsoft.Extensions.Options;
using Shokunin.Hosting;
using Shokunin.Hosting.AspNetCore;
using Shokunin.Hosting.Persistence.FileSystem;
using Shokunin.Hosting.Persistence.Mongo;
using Shokunin.Hosting.Persistence.Postgres;
using Shokunin.Statecharts.Durable;
using Shokunin.Workflows.Http;

namespace Dojo.Host.Shokunin;

/// <summary>
/// Dual-mode composition helper for Shokunin inside <c>Dojo.Host</c>:
/// embeds Shokunin in-process (FileSystem default, or Postgres/Mongo) under <c>/api/modules/workflows/v1/*</c>,
/// or configures remote YARP proxying when <c>Host:Shokunin:Mode</c> is <c>Remote</c>.
/// </summary>
public static class ShokuninHostSetup
{
    public const string EmbeddedRoutePrefix = "api/modules/workflows";

    public static void AddDojoShokunin(this WebApplicationBuilder builder)
    {
        var shokuninConfig = builder.Configuration
            .GetSection(DojoHostOptions.SectionName)
            .Get<DojoHostOptions>()?.Shokunin ?? new ShokuninOptions();

        builder.Services.AddHttpClient("ShokuninRemote");
        builder.Services.AddSingleton<WorkflowDraftService>();

        if (!shokuninConfig.IsEmbedded)
        {
            var gateOptions = builder.Configuration
                .GetSection(DojoHostOptions.SectionName)
                .Get<DojoHostOptions>()?.Gate ?? new GateOptions();
            if (!gateOptions.AllowInMemoryStore)
            {
                throw new InvalidOperationException(
                    "The Gate keeps its records on the embedded workflow engine, and Host:Shokunin:Mode is 'Remote'. " +
                    "Set Host:Gate:AllowInMemoryStore to true to keep the Gate in memory (lost when the host stops), or use the embedded engine.");
            }

            builder.Services.AddSingleton<IGateStore, InMemoryGateStore>();
            return;
        }

        var dataPath = ResolveFileSystemDataPath(shokuninConfig.DataPath, builder.Environment);

        builder.AddShokuninWeb(shokunin =>
        {
            var persistence = (shokuninConfig.Persistence ?? "FileSystem").Trim();
            if (string.Equals(persistence, "Postgres", StringComparison.OrdinalIgnoreCase))
            {
                if (string.IsNullOrWhiteSpace(shokuninConfig.ConnectionString))
                {
                    throw new InvalidOperationException(
                        "Host:Shokunin:ConnectionString is required when Host:Shokunin:Persistence is 'Postgres'.");
                }

                shokunin.UsePostgresPersistence(shokuninConfig.ConnectionString);
            }
            else if (string.Equals(persistence, "Mongo", StringComparison.OrdinalIgnoreCase))
            {
                if (string.IsNullOrWhiteSpace(shokuninConfig.ConnectionString))
                {
                    throw new InvalidOperationException(
                        "Host:Shokunin:ConnectionString is required when Host:Shokunin:Persistence is 'Mongo'.");
                }

                var dbName = string.IsNullOrWhiteSpace(shokuninConfig.DatabaseName)
                    ? "dojo_shokunin"
                    : shokuninConfig.DatabaseName;
                shokunin.UseMongoPersistence(shokuninConfig.ConnectionString, dbName);
            }
            else
            {
                Directory.CreateDirectory(dataPath);
                shokunin.UseFileSystemPersistence(dataPath);
            }

            shokunin.Services.AddSingleton<IFlurlClient>(_ => new FlurlClient());

            shokunin
                .UseCustomAuth<DojoShokuninCurrentUser>()
                .ConfigureWeb(web => web.ConfigureForEmbeddedApp(routePrefix: EmbeddedRoutePrefix))
                .AddStep<HttpCallStep>("http-call")
                .AddStep<GateEffectStep>(ShokuninGateStore.EffectStepType)
                // Kata's workflow steps: validate a run-spec, then launch it and wait for `kata.done`.
                .AddStep<KataValidateStep>(KataStepTypes.Validate)
                .AddStep<KataLaunchStep>(KataStepTypes.Launch);
        });

        builder.Services.AddSingleton<IEntityTransitionObserver, ShokuninEventRelayObserver>();
        builder.Services.AddSingleton<ShokuninGateStore>();
        builder.Services.AddSingleton<IGateStore>(sp => sp.GetRequiredService<ShokuninGateStore>());
    }

    public static async Task InitializeDojoShokuninAsync(this WebApplication app)
    {
        var shokunin = app.Services.GetRequiredService<IOptions<DojoHostOptions>>().Value.Shokunin;
        if (!shokunin.IsEmbedded)
        {
            return;
        }

        await app.InitializeShokuninSchemaAsync();

        var gateStore = app.Services.GetRequiredService<ShokuninGateStore>();
        await gateStore.InitializeAsync();
    }

    public static void MapDojoShokunin(this WebApplication app)
    {
        var options = app.Services.GetRequiredService<IOptions<DojoHostOptions>>().Value;
        var shokunin = options.Shokunin;

        var gate = app.Services.GetRequiredService<GateService>();
        var drafts = app.Services.GetRequiredService<WorkflowDraftService>();

        // Register in-process post-approval effect handlers for both authoring module IDs ("workflows" and "statecharts").
        gate.RegisterInProcessEffectHandler("workflows", drafts.ApplyApprovedEffectAsync);
        gate.RegisterInProcessEffectHandler("statecharts", drafts.ApplyApprovedEffectAsync);

        if (shokunin.IsEmbedded)
        {
            var oidcConfigured = !string.IsNullOrWhiteSpace(options.Auth.Authority)
                && !string.IsNullOrWhiteSpace(options.Auth.ClientId);

            // Always clear any outer router match (such as the SPA MapFallback endpoint) before entering
            // Shokunin's app.Map("/api/modules/workflows", ...) branch so Shokunin's inner UseRouting
            // resolves its own FastEndpoints instead of re-executing the outer fallback endpoint.
            app.UseWhen(
                ctx => ctx.Request.Path.StartsWithSegments($"/{EmbeddedRoutePrefix}"),
                branch => branch.Use(async (ctx, next) =>
                {
                    ctx.SetEndpoint(null);
                    if ((HttpMethods.IsGet(ctx.Request.Method)
                         || HttpMethods.IsHead(ctx.Request.Method)
                         || HttpMethods.IsDelete(ctx.Request.Method))
                        && (ctx.Request.ContentLength is null or 0))
                    {
                        ctx.Request.ContentType = null;
                    }
                    if (!oidcConfigured && shokunin.AllowLocalLoopbackAuth && ctx.User.Identity?.IsAuthenticated != true)
                    {
                        // A local caller nobody vouched for is an agent: it reads the engine but never writes to it.
                        ctx.User = DojoActor.LocalAgent("DojoLocalLoopback");
                    }

                    var enginePath = ctx.Request.Path.Value?[(EmbeddedRoutePrefix.Length + 1)..] ?? string.Empty;
                    var refusal = await PlatformEntityGuard.CheckRequestAsync(ctx, enginePath);
                    if (refusal is not null)
                    {
                        ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
                        await ctx.Response.WriteAsJsonAsync(new { title = refusal, status = 403 });
                        return;
                    }

                    await next();
                }));

            app.MapShokuninEndpoints();
        }

        var resolvedDataPath = shokunin.IsEmbedded && string.Equals(shokunin.Persistence, "FileSystem", StringComparison.OrdinalIgnoreCase)
            ? ResolveFileSystemDataPath(shokunin.DataPath, app.Environment)
            : null;

        app.MapGet("/api/workflows/status", () => Results.Ok(new
        {
            mode = shokunin.IsEmbedded ? "embedded" : "remote",
            persistence = shokunin.IsEmbedded ? (shokunin.Persistence ?? "FileSystem").ToLowerInvariant() : "remote",
            dataPath = resolvedDataPath,
            remoteUrl = shokunin.IsEmbedded ? null : shokunin.RemoteUrl,
            apiBaseUrl = $"/{EmbeddedRoutePrefix}",
            ready = shokunin.IsEmbedded || !string.IsNullOrWhiteSpace(shokunin.RemoteUrl),
        }));

        app.MapPost("/api/workflows/drafts", (WorkflowDraftRequest request, HttpContext http, WorkflowDraftService draftService) =>
        {
            var actor = http.User.FindFirstValue("sub")
                ?? http.User.FindFirstValue(ClaimTypes.NameIdentifier)
                ?? http.User.Identity?.Name
                ?? "user:local";

            var (response, error, statusCode) = draftService.StageDraft(request, actor);
            return error is not null
                ? Results.Problem(title: error, statusCode: statusCode)
                : Results.Created($"/api/workflows/drafts/{response!.DraftRef}", response);
        });
    }

    public static string ResolveFileSystemDataPath(string? configuredPath, IHostEnvironment environment)
    {
        if (!string.IsNullOrWhiteSpace(configuredPath))
        {
            return Path.IsPathRooted(configuredPath)
                ? configuredPath
                : Path.GetFullPath(Path.Combine(environment.ContentRootPath, configuredPath));
        }

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!string.IsNullOrWhiteSpace(localAppData))
        {
            return Path.Combine(localAppData, "Dojo", "workflows");
        }

        return Path.Combine(Path.GetTempPath(), "dojo-workflows");
    }
}
