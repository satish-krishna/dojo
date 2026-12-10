using System.Security.Claims;
using Dojo.Host.Gate;
using Dojo.Host.Identity;
using Dojo.Host.Options;
using Flurl.Http;
using Kata.Workflows;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Options;
using Shokunin.Hosting;
using Shokunin.Hosting.AspNetCore;
using Shokunin.Hosting.Persistence.FileSystem;
using Shokunin.Hosting.Persistence.Mongo;
using Shokunin.Hosting.Persistence.Postgres;
using Shokunin.Hosting.Persistence.Sqlite;
using Shokunin.Statecharts.Durable;
using Shokunin.Workflows.Http;

namespace Dojo.Host.Shokunin;

/// <summary>
/// Dual-mode composition helper for Shokunin inside <c>Dojo.Host</c>:
/// embeds Shokunin in-process (SQLite default, or FileSystem/Postgres/Mongo) under <c>/api/modules/workflows/v1/*</c>,
/// or configures remote YARP proxying when <c>Host:Shokunin:Mode</c> is <c>Remote</c>.
/// </summary>
public static class ShokuninHostSetup
{
    public const string EmbeddedRoutePrefix = "api/modules/workflows";
    public const string DefaultPersistence = "Sqlite";
    public const string DefaultSqliteFileName = "shokunin.db";

    public static void AddDojoShokunin(this WebApplicationBuilder builder)
    {
        var hostConfig = builder.Configuration
            .GetSection(DojoHostOptions.SectionName)
            .Get<DojoHostOptions>() ?? new DojoHostOptions();
        var shokuninConfig = hostConfig.Shokunin;

        builder.Services.AddHttpClient("ShokuninRemote");
        builder.Services.AddSingleton<WorkflowDraftService>();

        if (!shokuninConfig.IsEmbedded)
        {
            var gateOptions = hostConfig.Gate;
            if (!gateOptions.AllowInMemoryStore)
            {
                throw new InvalidOperationException(
                    "The Gate keeps its records on the embedded workflow engine, and Host:Shokunin:Mode is 'Remote'. " +
                    "Set Host:Gate:AllowInMemoryStore to true to keep the Gate in memory (lost when the host stops), or use the embedded engine.");
            }

            builder.Services.AddSingleton<IGateStore, InMemoryGateStore>();
            return;
        }

        builder.AddShokuninWeb(shokunin =>
        {
            var persistence = string.IsNullOrWhiteSpace(shokuninConfig.Persistence)
                ? DefaultPersistence
                : shokuninConfig.Persistence.Trim();

            if (string.Equals(persistence, "Sqlite", StringComparison.OrdinalIgnoreCase))
            {
                string connectionString;
                if (!string.IsNullOrWhiteSpace(shokuninConfig.ConnectionString))
                {
                    connectionString = shokuninConfig.ConnectionString;
                }
                else
                {
                    var dbPath = ResolveSqliteDatabasePath(hostConfig, builder.Environment);
                    if (Path.GetDirectoryName(dbPath) is { Length: > 0 } dbDir)
                    {
                        Directory.CreateDirectory(dbDir);
                    }

                    connectionString = new SqliteConnectionStringBuilder
                    {
                        DataSource = dbPath,
                    }.ConnectionString;
                }

                shokunin.UseSqlitePersistence(connectionString);
            }
            else if (string.Equals(persistence, "FileSystem", StringComparison.OrdinalIgnoreCase))
            {
                var dataPath = DojoDataPaths.ResolveWorkflowsPath(hostConfig, builder.Environment);
                Directory.CreateDirectory(dataPath);
                shokunin.UseFileSystemPersistence(dataPath);
            }
            else if (string.Equals(persistence, "Postgres", StringComparison.OrdinalIgnoreCase))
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
                throw new InvalidOperationException(
                    $"Unsupported Host:Shokunin:Persistence '{persistence}'. Expected 'Sqlite', 'FileSystem', 'Postgres', or 'Mongo'.");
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

        var effectivePersistence = string.IsNullOrWhiteSpace(shokunin.Persistence)
            ? DefaultPersistence
            : shokunin.Persistence.Trim();
        var isSqliteUsingDataPath = shokunin.IsEmbedded
            && string.Equals(effectivePersistence, "Sqlite", StringComparison.OrdinalIgnoreCase)
            && string.IsNullOrWhiteSpace(shokunin.ConnectionString);
        var isFileSystem = shokunin.IsEmbedded
            && string.Equals(effectivePersistence, "FileSystem", StringComparison.OrdinalIgnoreCase);

        var resolvedDataPath = isSqliteUsingDataPath || isFileSystem
            ? DojoDataPaths.ResolveWorkflowsPath(options, app.Environment)
            : null;
        var resolvedDatabasePath = isSqliteUsingDataPath
            ? ResolveSqliteDatabasePath(options, app.Environment)
            : null;

        app.MapGet("/api/workflows/status", () => Results.Ok(new
        {
            mode = shokunin.IsEmbedded ? "embedded" : "remote",
            persistence = shokunin.IsEmbedded ? effectivePersistence.ToLowerInvariant() : "remote",
            dataPath = resolvedDataPath,
            databasePath = resolvedDatabasePath,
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

    public static string ResolveDataPath(string? configuredPath, IHostEnvironment environment)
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

    public static string ResolveSqliteDatabasePath(DojoHostOptions options, IHostEnvironment environment) =>
        ResolveSqlitePathFromFolder(DojoDataPaths.ResolveWorkflowsPath(options, environment));

    public static string ResolveSqliteDatabasePath(string? configuredDataPath, IHostEnvironment environment) =>
        ResolveSqlitePathFromFolder(ResolveDataPath(configuredDataPath, environment));

    private static string ResolveSqlitePathFromFolder(string resolved)
    {
        var ext = Path.GetExtension(resolved);
        if (string.Equals(ext, ".db", StringComparison.OrdinalIgnoreCase)
            || string.Equals(ext, ".sqlite", StringComparison.OrdinalIgnoreCase)
            || string.Equals(ext, ".sqlite3", StringComparison.OrdinalIgnoreCase))
        {
            return resolved;
        }

        return Path.Combine(resolved, DefaultSqliteFileName);
    }
}
