namespace Dojo.Host.Options;

public sealed class DojoHostOptions
{
    public const string SectionName = "Host";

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
}

public sealed class AuthOptions
{
    /// <summary>Keycloak OIDC realm authority URL (leave empty in local/test mode).</summary>
    public string? Authority { get; set; }

    public string? ClientId { get; set; }

    public string? ClientSecret { get; set; }

    public bool RequireHttpsMetadata { get; set; } = true;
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
