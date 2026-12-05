using Dojo.Host.Brand;
using Dojo.Host.Options;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Primitives;
using Yarp.ReverseProxy.Configuration;
using Yarp.ReverseProxy.Transforms;
using Yarp.ReverseProxy.Transforms.Builder;

namespace Dojo.Host.Proxy;

/// <summary>
/// Builds YARP reverse-proxy routes and clusters dynamically from DojoHostOptions.ModuleBackends so every external module's
/// API lives under `/api/modules/{moduleId}/*` with untrusted headers stripped and verified identity/trace headers
/// injected by the host.
/// </summary>
public sealed class ModuleProxyConfigProvider : IProxyConfigProvider
{
    private readonly InMemoryProxyConfig _config;

    public ModuleProxyConfigProvider(IOptions<DojoHostOptions> options)
    {
        var routes = new List<RouteConfig>();
        var clusters = new List<ClusterConfig>();

        var configuredBackends = new Dictionary<string, ModuleBackendOptions>(options.Value.ModuleBackends, StringComparer.Ordinal);
        if (!options.Value.Shokunin.IsEmbedded &&
            !string.IsNullOrWhiteSpace(options.Value.Shokunin.RemoteUrl) &&
            !configuredBackends.ContainsKey("workflows"))
        {
            configuredBackends["workflows"] = new ModuleBackendOptions
            {
                TargetUrl = options.Value.Shokunin.RemoteUrl.TrimEnd('/'),
            };
        }

        foreach (var (moduleId, backend) in configuredBackends)
        {
            var clusterId = $"module-{moduleId}";
            routes.Add(new RouteConfig
            {
                RouteId = $"route-module-{moduleId}",
                ClusterId = clusterId,
                Match = new RouteMatch { Path = $"/api/modules/{moduleId}/{{**catch-all}}" },
                Transforms =
                [
                    new Dictionary<string, string> { ["PathRemovePrefix"] = $"/api/modules/{moduleId}" },
                ],
                Metadata = new Dictionary<string, string> { ["ModuleId"] = moduleId },
            });

            clusters.Add(new ClusterConfig
            {
                ClusterId = clusterId,
                Destinations = new Dictionary<string, DestinationConfig>(StringComparer.OrdinalIgnoreCase)
                {
                    ["primary"] = new() { Address = backend.TargetUrl },
                },
            });
        }

        _config = new InMemoryProxyConfig(routes, clusters);
    }

    public IProxyConfig GetConfig() => _config;

    public static void ConfigureRequestTransforms(TransformBuilderContext context)
    {
        context.AddRequestTransform(transform =>
        {
            var http = transform.HttpContext;
            var deployment = http.RequestServices.GetRequiredService<ValidatedDeployment>();
            var hostOptions = http.RequestServices.GetRequiredService<IOptions<DojoHostOptions>>().Value;
            var moduleId = context.Route.Metadata?.GetValueOrDefault("ModuleId") ?? "unknown";

            foreach (var header in transform.ProxyRequest.Headers.Where(h => h.Key.StartsWith("X-Dojo-", StringComparison.OrdinalIgnoreCase)).ToList())
            {
                transform.ProxyRequest.Headers.Remove(header.Key);
            }

            if (string.Equals(moduleId, "workflows", StringComparison.Ordinal) &&
                !hostOptions.Shokunin.IsEmbedded &&
                !string.IsNullOrWhiteSpace(hostOptions.Shokunin.RemoteBearerToken))
            {
                transform.ProxyRequest.Headers.Remove("Authorization");
                transform.ProxyRequest.Headers.TryAddWithoutValidation(
                    "Authorization",
                    $"Bearer {hostOptions.Shokunin.RemoteBearerToken}");
            }

            var correlationId = http.TraceIdentifier;
            transform.ProxyRequest.Headers.TryAddWithoutValidation("X-Dojo-Correlation-Id", correlationId);
            transform.ProxyRequest.Headers.TryAddWithoutValidation("X-Dojo-Flavor", deployment.FlavorTerm);
            transform.ProxyRequest.Headers.TryAddWithoutValidation("X-Dojo-Module-Id", moduleId);

            if (http.User.Identity?.IsAuthenticated == true)
            {
                var sub = http.User.FindFirst("sub")?.Value ?? http.User.Identity.Name ?? string.Empty;
                var name = http.User.FindFirst("name")?.Value ?? http.User.Identity.Name ?? sub;
                var scopes = string.Join(' ', http.User.FindAll("scope").Select(c => c.Value));

                transform.ProxyRequest.Headers.TryAddWithoutValidation("X-Dojo-User-Sub", sub);
                transform.ProxyRequest.Headers.TryAddWithoutValidation("X-Dojo-User-Name", name);
                transform.ProxyRequest.Headers.TryAddWithoutValidation("X-Dojo-User-Scopes", scopes);
            }

            return ValueTask.CompletedTask;
        });
    }

    private sealed class InMemoryProxyConfig(IReadOnlyList<RouteConfig> routes, IReadOnlyList<ClusterConfig> clusters)
        : IProxyConfig
    {
        private readonly CancellationTokenSource _cts = new();

        public IReadOnlyList<RouteConfig> Routes => routes;
        public IReadOnlyList<ClusterConfig> Clusters => clusters;
        public IChangeToken ChangeToken => new CancellationChangeToken(_cts.Token);
    }
}
