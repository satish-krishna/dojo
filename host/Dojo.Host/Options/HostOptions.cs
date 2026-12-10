namespace Dojo.Host.Options;

public sealed class DojoHostOptions
{
    public const string SectionName = "Host";

    /// <summary>
    /// Optional unified Dojo data folder root. When set, derives <c>workflows/</c> (SQLite store), <c>catalog/</c>
    /// (one subfolder per agent), <c>context/</c> (Knowledge Base clones and registry), and <c>repos/</c>
    /// (cloned repositories for Hoshin SDLC changes) unless an individual subsystem path overrides it.
    /// </summary>
    public string? DataPath { get; set; }

    /// <summary>Folder containing the active deployment's brand.json, modules.json, and assets.</summary>
    public string DeploymentPath { get; set; } = "../../shell/deployments/dojo";

    /// <summary>Optional folder of preview deployments served under /deployments/{name}/.</summary>
    public string? DeploymentsRootPath { get; set; } = "../../shell/deployments";

    /// <summary>Optional folder containing the built Angular shell browser bundle.</summary>
    public string? ShellDistPath { get; set; }

    /// <summary>When true, refuses to start if brand.json or modules.json fails validation or contrast checks.</summary>
    public bool ValidateBrandOnStartup { get; set; } = true;

    public AuthOptions Auth { get; set; } = new();

    /// <summary>Per-module backend targets and optional signed post-approval effect callback configuration.</summary>
    public Dictionary<string, ModuleBackendOptions> ModuleBackends { get; set; } = new(StringComparer.Ordinal);

    /// <summary>Built-in Knowledge Base module configuration (fixtures, templates, skills).</summary>
    public KnowledgeOptions Knowledge { get; set; } = new();

    /// <summary>Dual-mode Shokunin workflow and statechart engine configuration (embedded or remote).</summary>
    public ShokuninOptions Shokunin { get; set; } = new();

    /// <summary>The Gate: how an approved change is retried, and whether a host without the embedded engine may keep the Gate in memory.</summary>
    public GateOptions Gate { get; set; } = new();

    /// <summary>The agent catalog: a folder with one subfolder per agent (<c>&lt;id&gt;/agent.json</c> and <c>retired/&lt;id&gt;/agent.json</c>).</summary>
    public AgentCatalogOptions AgentCatalog { get; set; } = new();

    /// <summary>Cloned Git repositories worked in the Hoshin SDLC changes module (<c>&lt;DataPath&gt;/repos/</c>).</summary>
    public ReposOptions Repos { get; set; } = new();
}

public sealed class AgentCatalogOptions
{
    /// <summary>The catalog folder holding <c>&lt;id&gt;/agent.json</c> and <c>retired/&lt;id&gt;/agent.json</c>. Defaults to <c>&lt;Host:DataPath&gt;/catalog</c> when DataPath is set.</summary>
    public string? Path { get; set; }
}

public sealed class ReposOptions
{
    /// <summary>Writable folder where the Changes module clones user-supplied Git repositories (one subfolder per repo). Defaults to <c>&lt;Host:DataPath&gt;/repos</c>.</summary>
    public string? Path { get; set; }

    /// <summary>Whether <c>file://</c> repository URLs may be cloned into the repos folder. Off on a shared host; on in the desktop app.</summary>
    public bool AllowLocalUrls { get; set; }
}

/// <summary>
/// Resolves Dojo's unified data directory layout (<c>workflows/</c>, <c>catalog/</c>, <c>context/</c>, <c>repos/</c>)
/// under <see cref="DojoHostOptions.DataPath"/> while still honoring explicit per-subsystem overrides.
/// </summary>
public static class DojoDataPaths
{
    public const string WorkflowsFolder = "workflows";
    public const string CatalogFolderName = "catalog";
    public const string ContextFolder = "context";
    public const string ReposFolder = "repos";
    public const string RegistryFileName = "kb-registry.json";

    public static string? ResolveDataRoot(DojoHostOptions options, IHostEnvironment environment) =>
        ResolveOptional(options.DataPath, environment.ContentRootPath);

    public static string ResolveWorkflowsPath(DojoHostOptions options, IHostEnvironment environment)
    {
        if (ResolveOptional(options.Shokunin.DataPath, environment.ContentRootPath) is { } explicitPath)
        {
            return explicitPath;
        }

        if (ResolveDataRoot(options, environment) is { } dataRoot)
        {
            return Path.Combine(dataRoot, WorkflowsFolder);
        }

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!string.IsNullOrWhiteSpace(localAppData))
        {
            return Path.Combine(localAppData, "Dojo", WorkflowsFolder);
        }

        return Path.Combine(Path.GetTempPath(), "dojo-workflows");
    }

    public static string? ResolveCatalogPath(DojoHostOptions options, IHostEnvironment environment)
    {
        if (ResolveOptional(options.AgentCatalog.Path, environment.ContentRootPath) is { } explicitPath)
        {
            return explicitPath;
        }

        return ResolveDataRoot(options, environment) is { } dataRoot
            ? Path.Combine(dataRoot, CatalogFolderName)
            : null;
    }

    public static string? ResolveContextCachePath(DojoHostOptions options, IHostEnvironment environment)
    {
        if (ResolveOptional(options.Knowledge.CachePath, environment.ContentRootPath) is { } explicitPath)
        {
            return explicitPath;
        }

        return ResolveDataRoot(options, environment) is { } dataRoot
            ? Path.Combine(dataRoot, ContextFolder)
            : null;
    }

    public static string? ResolveContextRegistryPath(DojoHostOptions options, IHostEnvironment environment)
    {
        if (ResolveOptional(options.Knowledge.RegistryPath, environment.ContentRootPath) is { } explicitPath)
        {
            return explicitPath;
        }

        return ResolveDataRoot(options, environment) is { } dataRoot
            ? Path.Combine(dataRoot, ContextFolder, RegistryFileName)
            : null;
    }

    public static string ResolveContextRepositoriesPath(DojoHostOptions options, string contentRoot)
    {
        if (ResolveOptional(options.Knowledge.RepositoriesPath, contentRoot) is { } explicitPath)
        {
            return explicitPath;
        }

        if (ResolveOptional(options.DataPath, contentRoot) is { } dataRoot)
        {
            return Path.Combine(dataRoot, ContextFolder);
        }

        if (ResolveOptional(options.Knowledge.CachePath, contentRoot) is { } cachePath)
        {
            return cachePath;
        }

        return Path.Combine(Path.GetTempPath(), "dojo-host", ContextFolder);
    }

    public static string ResolveReposPath(DojoHostOptions options, IHostEnvironment environment)
    {
        if (ResolveOptional(options.Repos.Path, environment.ContentRootPath) is { } explicitPath)
        {
            return explicitPath;
        }

        if (ResolveDataRoot(options, environment) is { } dataRoot)
        {
            return Path.Combine(dataRoot, ReposFolder);
        }

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!string.IsNullOrWhiteSpace(localAppData))
        {
            return Path.Combine(localAppData, "Dojo", ReposFolder);
        }

        return Path.Combine(Path.GetTempPath(), "dojo-repos");
    }

    private static string? ResolveOptional(string? configured, string contentRoot)
    {
        if (string.IsNullOrWhiteSpace(configured))
        {
            return null;
        }

        return Path.IsPathRooted(configured)
            ? configured
            : Path.GetFullPath(Path.Combine(contentRoot, configured));
    }
}

public sealed class GateOptions
{
    /// <summary>Time between attempts to deliver an approved change (a TimeSpan, for example 00:00:05).</summary>
    public string EffectRetryInterval { get; set; } = "00:00:05";

    /// <summary>Retries after the first attempt before the item moves to effect_failed and waits for the person.</summary>
    public int EffectMaxRetries { get; set; } = 3;

    /// <summary>Lets a host whose workflow engine is remote keep the Gate in memory (lost on restart). Off by default, so the Gate never silently loses records.</summary>
    public bool AllowInMemoryStore { get; set; }

    /// <summary>The Gate policy file (deployment data, <c>host/schemas/gate-policy.schema.json</c>): which evidence a proposal needs before it may be approved. Unset means none.</summary>
    public string? PolicyPath { get; set; }
}

public sealed class ShokuninOptions
{
    /// <summary>Hosting mode: "Embedded" (in-process inside Dojo.Host, default) or "Remote" (proxied via YARP).</summary>
    public string Mode { get; set; } = "Embedded";

    /// <summary>Embedded persistence store: "Sqlite" (default), "FileSystem", "Postgres", or "Mongo".</summary>
    public string Persistence { get; set; } = "Sqlite";

    /// <summary>Directory for local Sqlite (<c>shokunin.db</c>) or FileSystem persistence. When empty, defaults to a writable per-user data directory.</summary>
    public string? DataPath { get; set; }

    /// <summary>Connection string required when Persistence is "Postgres" or "Mongo", and optionally overrides DataPath when Persistence is "Sqlite".</summary>
    public string? ConnectionString { get; set; }

    /// <summary>Database name used when Persistence is "Mongo".</summary>
    public string DatabaseName { get; set; } = "dojo_shokunin";

    /// <summary>Upstream Shokunin base URL used when Mode is "Remote" (e.g. https://shokunin.internal).</summary>
    public string? RemoteUrl { get; set; }

    /// <summary>Optional server-side bearer token attached when proxying or dispatching effects to a Remote Shokunin host.</summary>
    public string? RemoteBearerToken { get; set; }

    /// <summary>When true and OIDC Auth:Authority is unset, local callers reach the engine: the person (desktop secret) with every scope, agents read-only.</summary>
    public bool AllowLocalLoopbackAuth { get; set; } = true;

    public bool IsEmbedded => !string.Equals(Mode, "Remote", StringComparison.OrdinalIgnoreCase);
}

public sealed class KnowledgeOptions
{
    /// <summary>Optional path to a local or synced Knowledge Base catalog folder (systems/ and articles/).</summary>
    public string? CatalogPath { get; set; }

    /// <summary>
    /// Optional path to an <c>intent</c> folder whose repository context folders (<c>&lt;system&gt;/context/&lt;repository&gt;/</c>,
    /// written by the hoshin context skill) are read as Knowledge Base systems, as they are.
    /// </summary>
    public string? ContextPath { get; set; }

    /// <summary>Optional path to clearly marked sample fixtures (used when CatalogPath is unset; leave empty in production).</summary>
    public string? SampleFixturesPath { get; set; } = "../../knowledge/samples";

    /// <summary>Path to Knowledge Base templates and consumer skills bundled into downloaded workspaces.</summary>
    public string? TemplatesRootPath { get; set; } = "../../knowledge";

    /// <summary>Optional writable JSON file persisting runtime-added KB systems and distribution overrides.</summary>
    public string? RegistryPath { get; set; }

    /// <summary>Optional writable directory where pulled upstream KB packages are extracted and cached.</summary>
    public string? CachePath { get; set; }

    /// <summary>
    /// Optional writable directory where the host keeps the clones of <c>repository</c> sources (one folder per system).
    /// Defaults to <c>repositories/</c> under <see cref="CachePath"/>, else a folder under the system temp directory.
    /// </summary>
    public string? RepositoriesPath { get; set; }

    /// <summary>
    /// Whether a <c>repository</c> source may be a folder on this machine (read in place) or a <c>file://</c> URL. Off on
    /// a shared host, where only <c>https://</c> repositories are cloned; the desktop app turns it on.
    /// </summary>
    public bool AllowLocalRepositories { get; set; }

    /// <summary>Optional base URL override for GitHub API calls (defaults to https://api.github.com; useful for GHES or tests).</summary>
    public string? GitHubApiBaseUrl { get; set; }

    /// <summary>Server-side named authentication profiles referenced by authProfileRef (never exposed to browser clients).</summary>
    public Dictionary<string, KnowledgeAuthProfileOptions> AuthProfiles { get; set; } = new(StringComparer.OrdinalIgnoreCase);
}

public sealed class KnowledgeAuthProfileOptions
{
    public string? Token { get; set; }
    public string? Username { get; set; }
    public string? Scheme { get; set; }
}

public sealed class AuthOptions
{
    /// <summary>Keycloak OIDC realm authority URL (leave empty in local/test mode).</summary>
    public string? Authority { get; set; }

    public string? ClientId { get; set; }

    public string? ClientSecret { get; set; }

    public bool RequireHttpsMetadata { get; set; } = true;

    /// <summary>
    /// The desktop window's per-launch secret. A request that carries it in <c>X-Dojo-Desktop-Secret</c> is the person;
    /// every other caller without an identity provider is an agent. Prefer <see cref="ReadDesktopSecretFromStdin"/>:
    /// a value set here through an environment variable can be read by other processes of the same user.
    /// </summary>
    public string? DesktopSecret { get; set; }

    /// <summary>When true, the host reads <see cref="DesktopSecret"/> from the first line of its standard input at start-up (how the desktop wrapper hands it over).</summary>
    public bool ReadDesktopSecretFromStdin { get; set; }

    /// <summary>Development only: every caller without the desktop secret is treated as this person. Refused outside the Development environment.</summary>
    public DevIdentityOptions? DevIdentity { get; set; }
}

public sealed class DevIdentityOptions
{
    public string? Subject { get; set; }

    public string? Name { get; set; }
}

public sealed class ModuleBackendOptions
{
    /// <summary>Upstream HTTP base URL proxied from /api/modules/{moduleId}/*.</summary>
    public required string TargetUrl { get; set; }

    /// <summary>Optional internal endpoint invoked after Gate approval (e.g. http://module/internal/effects/execute).</summary>
    public string? EffectCallbackUrl { get; set; }

    /// <summary>Shared secret used to compute X-Dojo-Signature-256 HMAC-SHA256 on effect callbacks.</summary>
    public string? EffectSigningSecret { get; set; }
}
