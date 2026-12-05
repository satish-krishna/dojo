using System.Security.Claims;
using Dojo.Host.Options;
using Microsoft.Extensions.Options;
using Shokunin.SharedKernel;

namespace Dojo.Host.Shokunin;

/// <summary>
/// Bridges Dojo's HTTP authentication context (Keycloak OIDC cookie session, test principal, or local desktop loopback)
/// into Shokunin's <see cref="ICurrentUser"/> and six capability scopes without leaking ASP.NET Core claims into Shokunin.
/// </summary>
public sealed class DojoShokuninCurrentUser(
    IHttpContextAccessor httpContextAccessor,
    IOptions<DojoHostOptions> hostOptions) : ICurrentUser
{
    private static readonly IReadOnlySet<string> AllScopes =
        Scopes.All.ToHashSet(StringComparer.Ordinal);

    private static readonly IReadOnlySet<string> AgentScopes =
        new HashSet<string>(StringComparer.Ordinal)
        {
            Scopes.DefinitionsRead,
            Scopes.EntitiesRead,
            Scopes.CommandsRead,
        };

    private static readonly IReadOnlySet<string> EmptyScopes =
        new HashSet<string>(StringComparer.Ordinal);

    public bool IsAuthenticated => Resolve().Authenticated;

    public string? Actor => Resolve().Actor;

    public IReadOnlySet<string> ScopesSet => Resolve().Scopes;

    IReadOnlySet<string> ICurrentUser.Scopes => ScopesSet;

    private (bool Authenticated, string? Actor, IReadOnlySet<string> Scopes) Resolve()
    {
        var http = httpContextAccessor.HttpContext;
        var options = hostOptions.Value;
        var oidcConfigured = !string.IsNullOrWhiteSpace(options.Auth.Authority)
            && !string.IsNullOrWhiteSpace(options.Auth.ClientId);

        if (http?.User.Identity?.IsAuthenticated == true)
        {
            var subject = http.User.FindFirstValue("sub")
                ?? http.User.FindFirstValue(ClaimTypes.NameIdentifier)
                ?? http.User.Identity.Name
                ?? "user:authenticated";

            var actorType = http.User.FindFirstValue("actor_type");
            if (string.Equals(actorType, "agent", StringComparison.OrdinalIgnoreCase))
            {
                return (true, $"agent:{subject}", AgentScopes);
            }

            var explicitScopes = http.User.FindAll("scope")
                .SelectMany(c => c.Value.Split(' ', StringSplitOptions.RemoveEmptyEntries))
                .Where(s => AllScopes.Contains(s))
                .ToHashSet(StringComparer.Ordinal);

            // When an authenticated human user carries Dojo's BFF session without explicit Shokunin scope claims,
            // map their interactive console session to the full operator scope set (mutations still go through Gate in UI).
            var effectiveScopes = explicitScopes.Count > 0 ? explicitScopes : AllScopes;
            return (true, subject, effectiveScopes);
        }

        // In local development / Tauri desktop loopback sidecar mode (no OIDC authority configured),
        // grant the local operator Shokunin scopes while keeping Gate human-only decisions strictly gated on Program.cs.
        if (!oidcConfigured && options.Shokunin.AllowLocalLoopbackAuth)
        {
            return (true, "user:local", AllScopes);
        }

        return (false, null, EmptyScopes);
    }
}
