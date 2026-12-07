using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Dojo.Host.Options;
using Microsoft.Extensions.Options;

namespace Dojo.Host.Knowledge;

public sealed record KnowledgeDistributionDownload(
    byte[]? ZipBytes,
    string? ExpectedSha256,
    string? Version,
    string? Error);

/// <summary>
/// Pluggable per-system distribution provider abstraction for discovering latest KB package versions
/// and pulling verified ZIP archives from GitHub Releases, Confluence attachments, shared folders,
/// SharePoint links, or HTTP indexes.
/// </summary>
public interface IKnowledgeDistributionProvider
{
    string Type { get; }

    Task<KnowledgeUpstreamProbe> CheckLatestAsync(
        string systemId,
        string? localVersion,
        string? localSha256,
        KnowledgeDistributionConfig config,
        CancellationToken ct);

    Task<KnowledgeDistributionDownload> DownloadPackageAsync(
        string systemId,
        KnowledgeDistributionConfig config,
        CancellationToken ct);
}

public sealed partial class KnowledgeDistributionRegistry
{
    public static readonly IReadOnlyList<string> SupportedTypes =
    [
        "shared-folder",
        "github-release",
        "confluence-attachment",
        "sharepoint-link",
        "http-index",
        RepositorySource.Type,
    ];

    private readonly Dictionary<string, IKnowledgeDistributionProvider> _providers;

    public KnowledgeDistributionRegistry(IEnumerable<IKnowledgeDistributionProvider> providers)
    {
        _providers = providers.ToDictionary(p => p.Type, StringComparer.OrdinalIgnoreCase);
    }

    public IKnowledgeDistributionProvider? Resolve(string? type) =>
        string.IsNullOrWhiteSpace(type) ? null : _providers.GetValueOrDefault(type.Trim());

    public static (KnowledgeDistributionConfig? Normalized, string? Error) Validate(KnowledgeDistributionConfig? config)
    {
        if (config is null) return (null, "Distribution configuration is required.");
        var type = (config.Type ?? string.Empty).Trim().ToLowerInvariant();
        if (!SupportedTypes.Contains(type, StringComparer.OrdinalIgnoreCase))
        {
            return (null, $"Unsupported distribution type '{config.Type}'. Supported: {string.Join(", ", SupportedTypes)}.");
        }

        var location = (config.BaseLocation ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(location))
        {
            return (null, "Distribution baseLocation is required.");
        }

        if (type is "sharepoint-link" or "http-index" or "confluence-attachment")
        {
            if (!location.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                !location.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                return (null, $"Distribution type '{type}' requires an http:// or https:// baseLocation.");
            }
        }

        var authRef = string.IsNullOrWhiteSpace(config.AuthProfileRef) ? null : config.AuthProfileRef.Trim();
        if (authRef is not null && !AuthRefRegex().IsMatch(authRef))
        {
            return (null, "authProfileRef may contain only letters, digits, dots, underscores, and hyphens.");
        }

        if (type == RepositorySource.Type)
        {
            // The channel of a repository source is the branch it follows; none means the repository's default branch.
            var branch = string.IsNullOrWhiteSpace(config.Channel) ? null : config.Channel.Trim();
            var repoLocation = location.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                            location.StartsWith("file://", StringComparison.OrdinalIgnoreCase)
                ? location.TrimEnd('/')
                : location;
            var repoError = RepositorySource.ValidateConfig(repoLocation, branch);
            if (repoError is not null) return (null, repoError);
            return (
                new KnowledgeDistributionConfig(
                    Type: type,
                    BaseLocation: repoLocation,
                    Channel: branch,
                    BrowseUrl: string.IsNullOrWhiteSpace(config.BrowseUrl) ? null : config.BrowseUrl.Trim(),
                    AuthProfileRef: authRef),
                null);
        }

        return (
            new KnowledgeDistributionConfig(
                Type: type,
                BaseLocation: location.TrimEnd('/'),
                AssetName: string.IsNullOrWhiteSpace(config.AssetName) ? null : config.AssetName.Trim(),
                PointerAsset: string.IsNullOrWhiteSpace(config.PointerAsset) ? null : config.PointerAsset.Trim(),
                PageId: string.IsNullOrWhiteSpace(config.PageId) ? null : config.PageId.Trim(),
                Channel: string.IsNullOrWhiteSpace(config.Channel) ? "latest" : config.Channel.Trim(),
                BrowseUrl: string.IsNullOrWhiteSpace(config.BrowseUrl) ? null : config.BrowseUrl.Trim(),
                AuthProfileRef: authRef),
            null);
    }

    internal static (string? Token, string? Username, string? Scheme) ResolveAuth(
        KnowledgeOptions options,
        string? authProfileRef,
        params string[] envFallbackNames)
    {
        if (!string.IsNullOrWhiteSpace(authProfileRef) &&
            options.AuthProfiles.TryGetValue(authProfileRef.Trim(), out var profile) &&
            !string.IsNullOrWhiteSpace(profile.Token))
        {
            return (profile.Token.Trim(), profile.Username?.Trim(), profile.Scheme?.Trim());
        }

        foreach (var envName in envFallbackNames)
        {
            var value = Environment.GetEnvironmentVariable(envName);
            if (!string.IsNullOrWhiteSpace(value))
            {
                return (value.Trim(), null, null);
            }
        }

        return (null, null, null);
    }

    internal static void ApplyAuthHeader(HttpRequestMessage req, string? token, string? username, string? scheme)
    {
        if (string.IsNullOrWhiteSpace(token)) return;
        if (!string.IsNullOrWhiteSpace(username) || string.Equals(scheme, "Basic", StringComparison.OrdinalIgnoreCase))
        {
            var raw = $"{username ?? string.Empty}:{token}";
            req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes(raw)));
        }
        else
        {
            req.Headers.Authorization = new AuthenticationHeaderValue(string.IsNullOrWhiteSpace(scheme) ? "Bearer" : scheme, token);
        }
    }

    internal static string ComputeComparisonStatus(string? localVersion, string? upstreamVersion, string? localSha256, string? upstreamSha256)
    {
        if (string.IsNullOrWhiteSpace(upstreamVersion)) return "unreachable";
        if (string.IsNullOrWhiteSpace(localVersion)) return "update-available";

        var cmp = CompareSemVer(upstreamVersion, localVersion);
        if (cmp > 0) return "update-available";
        if (cmp == 0 && !string.IsNullOrWhiteSpace(upstreamSha256) && !string.IsNullOrWhiteSpace(localSha256) &&
            !string.Equals(upstreamSha256, localSha256, StringComparison.OrdinalIgnoreCase))
        {
            return "update-available";
        }
        return "up-to-date";
    }

    internal static int CompareSemVer(string a, string b)
    {
        static int[] Parse(string v)
        {
            var core = v.Trim().TrimStart('v', 'V').Split('-', '+')[0];
            var parts = core.Split('.');
            return
            [
                parts.Length > 0 && int.TryParse(parts[0], out var major) ? major : 0,
                parts.Length > 1 && int.TryParse(parts[1], out var minor) ? minor : 0,
                parts.Length > 2 && int.TryParse(parts[2], out var patch) ? patch : 0,
            ];
        }

        var pa = Parse(a);
        var pb = Parse(b);
        for (var i = 0; i < 3; i++)
        {
            var diff = pa[i].CompareTo(pb[i]);
            if (diff != 0) return diff;
        }
        return 0;
    }

    internal static string? ParseSha256Text(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var match = Sha256Regex().Match(raw);
        return match.Success ? match.Value.ToLowerInvariant() : null;
    }

    internal static string? ExtractSemVer(string? input)
    {
        if (string.IsNullOrWhiteSpace(input)) return null;
        var match = SemVerRegex().Match(input);
        return match.Success ? match.Groups[1].Value : null;
    }

    [GeneratedRegex("^[a-zA-Z0-9._-]+$")]
    private static partial Regex AuthRefRegex();

    [GeneratedRegex(@"\b[a-fA-F0-9]{64}\b")]
    private static partial Regex Sha256Regex();

    [GeneratedRegex(@"v?(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)")]
    private static partial Regex SemVerRegex();
}

internal sealed record PointerMetadata(
    string? SystemId,
    string? Version,
    string? Sha256,
    string? KitSha256,
    string? AssetFile,
    string? AssetUrl,
    string? GeneratedAt,
    string? Summary);

/// <summary>1. Local, UNC, or OneDrive/SharePoint-synced shared folder provider.</summary>
public sealed class SharedFolderDistributionProvider : IKnowledgeDistributionProvider
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
    };

    public string Type => "shared-folder";

    public Task<KnowledgeUpstreamProbe> CheckLatestAsync(
        string systemId,
        string? localVersion,
        string? localSha256,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var baseDir = config.BaseLocation;
        if (!Directory.Exists(baseDir))
        {
            return Task.FromResult(new KnowledgeUpstreamProbe(
                systemId, Type, "unreachable", localVersion, null, null, null, null, config.BrowseUrl,
                $"Shared folder not found: {baseDir}"));
        }

        // 1. Prefer lightweight pointer file (<systemId>-latest.json or latest.json).
        var pointerName = config.PointerAsset ?? $"{systemId}-latest.json";
        var pointerPath = Path.Combine(baseDir, pointerName);
        if (!File.Exists(pointerPath)) pointerPath = Path.Combine(baseDir, "latest.json");

        if (File.Exists(pointerPath))
        {
            try
            {
                var pointer = JsonSerializer.Deserialize<PointerMetadata>(File.ReadAllText(pointerPath), JsonOptions);
                if (!string.IsNullOrWhiteSpace(pointer?.Version))
                {
                    var upstreamSha = pointer.KitSha256 ?? pointer.Sha256;
                    var status = KnowledgeDistributionRegistry.ComputeComparisonStatus(localVersion, pointer.Version, localSha256, upstreamSha);
                    var zipFile = pointer.AssetFile ?? config.AssetName ?? $"{systemId}-knowledge-workspace.zip";
                    return Task.FromResult(new KnowledgeUpstreamProbe(
                        systemId, Type, status, localVersion, pointer.Version, pointer.Sha256, pointer.GeneratedAt,
                        Path.Combine(baseDir, zipFile), config.BrowseUrl ?? baseDir,
                        status == "update-available"
                            ? $"Newer version v{pointer.Version} found in shared folder."
                            : $"Up to date at v{pointer.Version} in shared folder."));
                }
            }
            catch (Exception ex)
            {
                return Task.FromResult(new KnowledgeUpstreamProbe(
                    systemId, Type, "unreachable", localVersion, null, null, null, null, config.BrowseUrl,
                    $"Invalid pointer file {pointerPath}: {ex.Message}"));
            }
        }

        // 2. Otherwise scan versioned kit folders (<base>/systems/<id>/<semver>/manifest.json or <base>/<semver>/manifest.json).
        var (latestVer, latestDir, generatedAt) = FindLatestVersionFolder(baseDir, systemId);
        if (latestVer is null || latestDir is null)
        {
            return Task.FromResult(new KnowledgeUpstreamProbe(
                systemId, Type, "unreachable", localVersion, null, null, null, null, config.BrowseUrl ?? baseDir,
                $"No {pointerName} or versioned manifest.json found under {baseDir}."));
        }

        var folderStatus = KnowledgeDistributionRegistry.ComputeComparisonStatus(localVersion, latestVer, localSha256, null);
        return Task.FromResult(new KnowledgeUpstreamProbe(
            systemId, Type, folderStatus, localVersion, latestVer, null, generatedAt, latestDir, config.BrowseUrl ?? baseDir,
            folderStatus == "update-available"
                ? $"Newer version v{latestVer} available in {latestDir}."
                : $"Up to date at v{latestVer}."));
    }

    public Task<KnowledgeDistributionDownload> DownloadPackageAsync(
        string systemId,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var baseDir = config.BaseLocation;
        if (!Directory.Exists(baseDir))
            return Task.FromResult(new KnowledgeDistributionDownload(null, null, null, $"Shared folder not found: {baseDir}"));

        var pointerName = config.PointerAsset ?? $"{systemId}-latest.json";
        var pointerPath = Path.Combine(baseDir, pointerName);
        if (!File.Exists(pointerPath)) pointerPath = Path.Combine(baseDir, "latest.json");

        string? expectedSha = null;
        string? version = null;
        var assetFile = config.AssetName ?? $"{systemId}-knowledge-workspace.zip";

        if (File.Exists(pointerPath))
        {
            var pointer = JsonSerializer.Deserialize<PointerMetadata>(File.ReadAllText(pointerPath), JsonOptions);
            expectedSha = pointer?.Sha256;
            version = pointer?.Version;
            if (!string.IsNullOrWhiteSpace(pointer?.AssetFile)) assetFile = pointer.AssetFile;
        }

        var zipPath = Path.Combine(baseDir, assetFile);
        if (File.Exists(zipPath))
        {
            var shaSidecar = $"{zipPath}.sha256";
            if (expectedSha is null && File.Exists(shaSidecar))
            {
                expectedSha = KnowledgeDistributionRegistry.ParseSha256Text(File.ReadAllText(shaSidecar));
            }
            return Task.FromResult(new KnowledgeDistributionDownload(File.ReadAllBytes(zipPath), expectedSha, version, null));
        }

        // Pack the latest version folder on the fly into an in-memory ZIP so KnowledgeService imports it uniformly.
        var (latestVer, latestDir, _) = FindLatestVersionFolder(baseDir, systemId);
        if (latestVer is null || latestDir is null)
            return Task.FromResult(new KnowledgeDistributionDownload(null, null, null, $"No ZIP ({assetFile}) or kit directory found under {baseDir}."));

        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            foreach (var file in Directory.GetFiles(latestDir, "*", SearchOption.AllDirectories))
            {
                var rel = Path.GetRelativePath(latestDir, file).Replace('\\', '/');
                var entry = archive.CreateEntry($"systems/{systemId}/{rel}", CompressionLevel.Fastest);
                using var stream = entry.Open();
                using var fs = File.OpenRead(file);
                fs.CopyTo(stream);
            }
        }
        return Task.FromResult(new KnowledgeDistributionDownload(ms.ToArray(), null, latestVer, null));
    }

    private static (string? Version, string? Dir, string? GeneratedAt) FindLatestVersionFolder(string baseDir, string systemId)
    {
        var candidates = new[]
        {
            Path.Combine(baseDir, "systems", systemId),
            Path.Combine(baseDir, systemId),
            baseDir,
        };

        string? bestVer = null;
        string? bestDir = null;
        string? bestGen = null;

        foreach (var root in candidates)
        {
            if (!Directory.Exists(root)) continue;
            var directManifest = Path.Combine(root, "manifest.json");
            if (File.Exists(directManifest))
            {
                var (v, g) = ReadManifestVersion(directManifest);
                if (v is not null && (bestVer is null || KnowledgeDistributionRegistry.CompareSemVer(v, bestVer) > 0))
                {
                    bestVer = v;
                    bestDir = root;
                    bestGen = g;
                }
            }

            foreach (var sub in Directory.GetDirectories(root))
            {
                var subManifest = Path.Combine(sub, "manifest.json");
                if (!File.Exists(subManifest)) continue;
                var (v, g) = ReadManifestVersion(subManifest);
                if (v is not null && (bestVer is null || KnowledgeDistributionRegistry.CompareSemVer(v, bestVer) > 0))
                {
                    bestVer = v;
                    bestDir = sub;
                    bestGen = g;
                }
            }
        }

        return (bestVer, bestDir, bestGen);
    }

    private static (string? Version, string? GeneratedAt) ReadManifestVersion(string manifestFile)
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(manifestFile));
            var v = doc.RootElement.TryGetProperty("version", out var vp) ? vp.GetString() : null;
            var g = doc.RootElement.TryGetProperty("generatedAt", out var gp) ? gp.GetString() : null;
            return (v, g);
        }
        catch
        {
            return (null, null);
        }
    }
}

/// <summary>
/// 2. GitHub Releases provider supporting both public and private repositories via server/env PAT
/// (`Host__Knowledge__AuthProfiles__<ref>__Token`, `DOJO_GITHUB_TOKEN`, or `GITHUB_TOKEN`).
/// Uses GitHub's API asset endpoint with Authorization stripped on 302 redirects for private repos.
/// </summary>
public sealed class GitHubReleaseDistributionProvider : IKnowledgeDistributionProvider
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
    };

    private readonly IOptions<DojoHostOptions> _hostOptions;
    private readonly HttpClient _noRedirectClient;
    private readonly HttpClient _plainClient;

    public GitHubReleaseDistributionProvider(IOptions<DojoHostOptions> hostOptions, HttpClient? customClient = null)
    {
        _hostOptions = hostOptions;
        if (customClient is not null)
        {
            _noRedirectClient = customClient;
            _plainClient = customClient;
        }
        else
        {
            _noRedirectClient = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
            {
                Timeout = TimeSpan.FromSeconds(30),
            };
            _plainClient = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
        }
    }

    public string Type => "github-release";

    public async Task<KnowledgeUpstreamProbe> CheckLatestAsync(
        string systemId,
        string? localVersion,
        string? localSha256,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var (ownerRepo, parseError) = ParseOwnerRepo(config.BaseLocation);
        if (parseError is not null || ownerRepo is null)
        {
            return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null, config.BrowseUrl, parseError ?? "Invalid GitHub repository.");
        }

        var (token, username, scheme) = KnowledgeDistributionRegistry.ResolveAuth(
            _hostOptions.Value.Knowledge, config.AuthProfileRef, "DOJO_GITHUB_TOKEN", "GITHUB_TOKEN");

        var apiBase = (_hostOptions.Value.Knowledge.GitHubApiBaseUrl ?? "https://api.github.com").TrimEnd('/');
        var releaseUrl = $"{apiBase}/repos/{ownerRepo}/releases/latest";

        using var req = new HttpRequestMessage(HttpMethod.Get, releaseUrl);
        req.Headers.UserAgent.ParseAdd("Dojo-KnowledgeBase/1.0");
        req.Headers.Accept.ParseAdd("application/vnd.github+json");
        KnowledgeDistributionRegistry.ApplyAuthHeader(req, token, username, scheme);

        HttpResponseMessage resp;
        try
        {
            resp = await _noRedirectClient.SendAsync(req, ct);
        }
        catch (Exception ex)
        {
            return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null, config.BrowseUrl,
                $"Could not contact GitHub Releases API: {ex.Message}");
        }

        using (resp)
        {
            if (resp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden ||
                (resp.StatusCode == HttpStatusCode.NotFound && string.IsNullOrWhiteSpace(token)))
            {
                var hint = string.IsNullOrWhiteSpace(config.AuthProfileRef)
                    ? "Set GITHUB_TOKEN or DOJO_GITHUB_TOKEN"
                    : $"Configure auth profile '{config.AuthProfileRef}' or set GITHUB_TOKEN";
                return new KnowledgeUpstreamProbe(
                    systemId, Type, "auth-required", localVersion, null, null, null, null,
                    config.BrowseUrl ?? $"https://github.com/{ownerRepo}/releases",
                    $"GitHub returned {(int)resp.StatusCode} for {ownerRepo}. {hint} to access private releases (or publish a release first).");
            }

            if (!resp.IsSuccessStatusCode)
            {
                return new KnowledgeUpstreamProbe(
                    systemId, Type, "unreachable", localVersion, null, null, null, null,
                    config.BrowseUrl ?? $"https://github.com/{ownerRepo}/releases",
                    $"GitHub Releases API returned {(int)resp.StatusCode} for {ownerRepo}.");
            }

            var json = await resp.Content.ReadAsStringAsync(ct);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var tagName = root.TryGetProperty("tag_name", out var tp) ? tp.GetString() : null;
            var htmlUrl = root.TryGetProperty("html_url", out var hp) ? hp.GetString() : config.BrowseUrl;
            var publishedAt = root.TryGetProperty("published_at", out var pp) ? pp.GetString() : null;

            var upstreamVersion = KnowledgeDistributionRegistry.ExtractSemVer(tagName) ?? tagName?.TrimStart('v', 'V');
            string? upstreamSha = null;
            string? kitSha = null;
            string? assetApiUrl = null;
            string? pointerApiUrl = null;
            string? shaApiUrl = null;

            var desiredAsset = config.AssetName ?? $"{systemId}-knowledge-workspace.zip";
            var desiredPointer = config.PointerAsset ?? $"{systemId}-latest.json";

            if (root.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
            {
                foreach (var asset in assets.EnumerateArray())
                {
                    var name = asset.TryGetProperty("name", out var np) ? np.GetString() ?? string.Empty : string.Empty;
                    var apiUrl = asset.TryGetProperty("url", out var up) ? up.GetString() : null;
                    if (string.Equals(name, desiredAsset, StringComparison.OrdinalIgnoreCase)) assetApiUrl = apiUrl;
                    else if (string.Equals(name, desiredPointer, StringComparison.OrdinalIgnoreCase)) pointerApiUrl = apiUrl;
                    else if (string.Equals(name, $"{desiredAsset}.sha256", StringComparison.OrdinalIgnoreCase)) shaApiUrl = apiUrl;
                }
            }

            // Read tiny pointer JSON (<systemId>-latest.json) if present on the release.
            if (!string.IsNullOrWhiteSpace(pointerApiUrl))
            {
                var pointerBytes = await DownloadGitHubAssetBytesAsync(pointerApiUrl, token, username, scheme, ct);
                if (pointerBytes is not null)
                {
                    try
                    {
                        var pointer = JsonSerializer.Deserialize<PointerMetadata>(pointerBytes, JsonOptions);
                        if (!string.IsNullOrWhiteSpace(pointer?.Version)) upstreamVersion = pointer.Version;
                        upstreamSha = pointer?.Sha256;
                        kitSha = pointer?.KitSha256;
                        if (!string.IsNullOrWhiteSpace(pointer?.GeneratedAt)) publishedAt = pointer.GeneratedAt;
                    }
                    catch
                    {
                        // Ignore malformed pointer; fall back to release tag.
                    }
                }
            }
            else if (!string.IsNullOrWhiteSpace(shaApiUrl))
            {
                var shaBytes = await DownloadGitHubAssetBytesAsync(shaApiUrl, token, username, scheme, ct);
                if (shaBytes is not null)
                {
                    upstreamSha = KnowledgeDistributionRegistry.ParseSha256Text(Encoding.UTF8.GetString(shaBytes));
                }
            }

            var status = KnowledgeDistributionRegistry.ComputeComparisonStatus(localVersion, upstreamVersion, localSha256, kitSha);
            var detail = status == "update-available"
                ? $"GitHub Release {tagName} (v{upstreamVersion}) is available for {ownerRepo}."
                : $"Up to date with GitHub Release {tagName} (v{upstreamVersion}).";

            return new KnowledgeUpstreamProbe(
                systemId, Type, status, localVersion, upstreamVersion, upstreamSha, publishedAt,
                assetApiUrl, htmlUrl, detail);
        }
    }

    public async Task<KnowledgeDistributionDownload> DownloadPackageAsync(
        string systemId,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var probe = await CheckLatestAsync(systemId, null, null, config, ct);
        if (probe.Status == "auth-required")
            return new KnowledgeDistributionDownload(null, null, null, probe.Detail);
        if (string.IsNullOrWhiteSpace(probe.DownloadUrl))
            return new KnowledgeDistributionDownload(null, null, probe.UpstreamVersion,
                $"Release asset '{config.AssetName ?? $"{systemId}-knowledge-workspace.zip"}' was not found on the latest GitHub Release ({probe.Detail}).");

        var (token, username, scheme) = KnowledgeDistributionRegistry.ResolveAuth(
            _hostOptions.Value.Knowledge, config.AuthProfileRef, "DOJO_GITHUB_TOKEN", "GITHUB_TOKEN");

        var bytes = await DownloadGitHubAssetBytesAsync(probe.DownloadUrl, token, username, scheme, ct);
        if (bytes is null || bytes.Length == 0)
            return new KnowledgeDistributionDownload(null, probe.UpstreamSha256, probe.UpstreamVersion,
                "Failed to download GitHub Release asset bytes.");

        return new KnowledgeDistributionDownload(bytes, probe.UpstreamSha256, probe.UpstreamVersion, null);
    }

    private async Task<byte[]?> DownloadGitHubAssetBytesAsync(
        string assetApiUrl,
        string? token,
        string? username,
        string? scheme,
        CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, assetApiUrl);
        req.Headers.UserAgent.ParseAdd("Dojo-KnowledgeBase/1.0");
        req.Headers.Accept.ParseAdd("application/octet-stream");
        KnowledgeDistributionRegistry.ApplyAuthHeader(req, token, username, scheme);

        using var resp = await _noRedirectClient.SendAsync(req, ct);
        if (resp.StatusCode is HttpStatusCode.Found or HttpStatusCode.MovedPermanently or HttpStatusCode.TemporaryRedirect or HttpStatusCode.RedirectKeepVerb)
        {
            var redirectLocation = resp.Headers.Location;
            if (redirectLocation is null) return null;
            // Critically: follow signed GitHub storage redirect WITHOUT forwarding Authorization header.
            using var redirectedReq = new HttpRequestMessage(HttpMethod.Get, redirectLocation);
            redirectedReq.Headers.UserAgent.ParseAdd("Dojo-KnowledgeBase/1.0");
            using var redirectedResp = await _plainClient.SendAsync(redirectedReq, ct);
            return redirectedResp.IsSuccessStatusCode ? await redirectedResp.Content.ReadAsByteArrayAsync(ct) : null;
        }

        return resp.IsSuccessStatusCode ? await resp.Content.ReadAsByteArrayAsync(ct) : null;
    }

    internal static (string? OwnerRepo, string? Error) ParseOwnerRepo(string baseLocation)
    {
        var trimmed = baseLocation.Trim().TrimEnd('/');
        if (Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
        {
            var segs = uri.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
            if (segs.Length >= 2) return ($"{segs[0]}/{segs[1].Replace(".git", "", StringComparison.OrdinalIgnoreCase)}", null);
            return (null, $"Could not extract owner/repo from '{baseLocation}'.");
        }

        var parts = trimmed.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 2) return ($"{parts[0]}/{parts[1]}", null);
        return (null, $"Expected 'owner/repo' or 'https://github.com/owner/repo', got '{baseLocation}'.");
    }
}

/// <summary>3. Confluence page attachments provider (Cloud v2 + Data Center v1 fallback).</summary>
public sealed partial class ConfluenceAttachmentDistributionProvider : IKnowledgeDistributionProvider
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
    };

    private readonly IOptions<DojoHostOptions> _hostOptions;
    private readonly HttpClient _http;

    public ConfluenceAttachmentDistributionProvider(IOptions<DojoHostOptions> hostOptions, HttpClient? customClient = null)
    {
        _hostOptions = hostOptions;
        _http = customClient ?? new HttpClient { Timeout = TimeSpan.FromSeconds(45) };
    }

    public string Type => "confluence-attachment";

    public async Task<KnowledgeUpstreamProbe> CheckLatestAsync(
        string systemId,
        string? localVersion,
        string? localSha256,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var (baseUrl, pageId) = ParseConfluenceTarget(config);
        if (string.IsNullOrWhiteSpace(pageId))
        {
            return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null,
                config.BrowseUrl ?? config.BaseLocation,
                "Confluence distribution requires a pageId (or a baseLocation containing /pages/<pageId>).");
        }

        var (token, username, scheme) = KnowledgeDistributionRegistry.ResolveAuth(
            _hostOptions.Value.Knowledge, config.AuthProfileRef, "DOJO_CONFLUENCE_TOKEN", "CONFLUENCE_TOKEN");

        var listUrl = $"{baseUrl}/api/v2/pages/{Uri.EscapeDataString(pageId)}/attachments?limit=50";
        using var req = new HttpRequestMessage(HttpMethod.Get, listUrl);
        req.Headers.Accept.ParseAdd("application/json");
        KnowledgeDistributionRegistry.ApplyAuthHeader(req, token, username, scheme);

        HttpResponseMessage resp;
        try
        {
            resp = await _http.SendAsync(req, ct);
        }
        catch (Exception ex)
        {
            return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null,
                config.BrowseUrl ?? config.BaseLocation, $"Could not reach Confluence API: {ex.Message}");
        }

        using (resp)
        {
            if (resp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
            {
                return new KnowledgeUpstreamProbe(systemId, Type, "auth-required", localVersion, null, null, null, null,
                    config.BrowseUrl ?? config.BaseLocation,
                    $"Confluence returned {(int)resp.StatusCode}. Configure auth profile '{config.AuthProfileRef ?? "confluence"}' or set CONFLUENCE_TOKEN.");
            }

            if (!resp.IsSuccessStatusCode)
            {
                return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null,
                    config.BrowseUrl ?? config.BaseLocation,
                    $"Confluence attachments API returned {(int)resp.StatusCode} for page {pageId}.");
            }

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            if (!doc.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
            {
                return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null,
                    config.BrowseUrl ?? config.BaseLocation, $"No attachments found on Confluence page {pageId}.");
            }

            var desiredAsset = config.AssetName ?? $"{systemId}-knowledge-workspace.zip";
            var desiredPointer = config.PointerAsset ?? $"{systemId}-latest.json";

            string? assetDownload = null;
            string? pointerDownload = null;
            string? detectedVersion = null;
            string? publishedAt = null;

            foreach (var item in results.EnumerateArray())
            {
                var title = item.TryGetProperty("title", out var tp) ? tp.GetString() ?? string.Empty : string.Empty;
                var dl = item.TryGetProperty("downloadLink", out var dlp)
                    ? dlp.GetString()
                    : (item.TryGetProperty("_links", out var links) && links.TryGetProperty("download", out var ldl) ? ldl.GetString() : null);
                var resolvedDl = ResolveAttachmentUrl(baseUrl, dl);

                if (string.Equals(title, desiredPointer, StringComparison.OrdinalIgnoreCase))
                {
                    pointerDownload = resolvedDl;
                }
                else if (string.Equals(title, desiredAsset, StringComparison.OrdinalIgnoreCase))
                {
                    assetDownload = resolvedDl;
                    detectedVersion ??= KnowledgeDistributionRegistry.ExtractSemVer(title);
                    if (item.TryGetProperty("version", out var verObj))
                    {
                        if (verObj.TryGetProperty("createdAt", out var ca)) publishedAt = ca.GetString();
                        if (detectedVersion is null && verObj.TryGetProperty("message", out var vm))
                            detectedVersion = KnowledgeDistributionRegistry.ExtractSemVer(vm.GetString());
                        if (detectedVersion is null && verObj.TryGetProperty("number", out var vn) && vn.TryGetInt32(out var num))
                            detectedVersion = $"0.0.{num}";
                    }
                }
            }

            string? upstreamSha = null;
            string? kitSha = null;
            if (!string.IsNullOrWhiteSpace(pointerDownload))
            {
                using var pReq = new HttpRequestMessage(HttpMethod.Get, pointerDownload);
                KnowledgeDistributionRegistry.ApplyAuthHeader(pReq, token, username, scheme);
                using var pResp = await _http.SendAsync(pReq, ct);
                if (pResp.IsSuccessStatusCode)
                {
                    try
                    {
                        var pointer = JsonSerializer.Deserialize<PointerMetadata>(await pResp.Content.ReadAsStringAsync(ct), JsonOptions);
                        if (!string.IsNullOrWhiteSpace(pointer?.Version)) detectedVersion = pointer.Version;
                        upstreamSha = pointer?.Sha256;
                        kitSha = pointer?.KitSha256;
                        if (!string.IsNullOrWhiteSpace(pointer?.GeneratedAt)) publishedAt = pointer.GeneratedAt;
                    }
                    catch
                    {
                        // Ignore malformed pointer JSON.
                    }
                }
            }

            if (assetDownload is null && detectedVersion is null)
            {
                return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null,
                    config.BrowseUrl ?? config.BaseLocation,
                    $"Attachment '{desiredAsset}' not found on Confluence page {pageId}.");
            }

            var status = KnowledgeDistributionRegistry.ComputeComparisonStatus(localVersion, detectedVersion, localSha256, kitSha);
            return new KnowledgeUpstreamProbe(
                systemId, Type, status, localVersion, detectedVersion, upstreamSha, publishedAt, assetDownload,
                config.BrowseUrl ?? config.BaseLocation,
                status == "update-available"
                    ? $"Confluence page {pageId} has v{detectedVersion} available."
                    : $"Up to date with Confluence page {pageId} (v{detectedVersion}).");
        }
    }

    public async Task<KnowledgeDistributionDownload> DownloadPackageAsync(
        string systemId,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var probe = await CheckLatestAsync(systemId, null, null, config, ct);
        if (probe.Status == "auth-required")
            return new KnowledgeDistributionDownload(null, null, null, probe.Detail);
        if (string.IsNullOrWhiteSpace(probe.DownloadUrl))
            return new KnowledgeDistributionDownload(null, probe.UpstreamSha256, probe.UpstreamVersion, probe.Detail);

        var (token, username, scheme) = KnowledgeDistributionRegistry.ResolveAuth(
            _hostOptions.Value.Knowledge, config.AuthProfileRef, "DOJO_CONFLUENCE_TOKEN", "CONFLUENCE_TOKEN");

        using var req = new HttpRequestMessage(HttpMethod.Get, probe.DownloadUrl);
        KnowledgeDistributionRegistry.ApplyAuthHeader(req, token, username, scheme);
        using var resp = await _http.SendAsync(req, ct);
        if (!resp.IsSuccessStatusCode)
            return new KnowledgeDistributionDownload(null, probe.UpstreamSha256, probe.UpstreamVersion,
                $"Confluence attachment download returned {(int)resp.StatusCode}.");

        var bytes = await resp.Content.ReadAsByteArrayAsync(ct);
        return new KnowledgeDistributionDownload(bytes, probe.UpstreamSha256, probe.UpstreamVersion, null);
    }

    private static (string BaseUrl, string? PageId) ParseConfluenceTarget(KnowledgeDistributionConfig config)
    {
        var trimmed = config.BaseLocation.Trim().TrimEnd('/');
        var pageId = config.PageId;
        var match = ConfluencePageRegex().Match(trimmed);
        if (match.Success)
        {
            pageId ??= match.Groups[1].Value;
            var idx = trimmed.IndexOf("/pages/", StringComparison.OrdinalIgnoreCase);
            if (idx > 0) trimmed = trimmed[..idx];
        }
        return (trimmed, pageId);
    }

    private static string? ResolveAttachmentUrl(string baseUrl, string? link)
    {
        if (string.IsNullOrWhiteSpace(link)) return null;
        if (link.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || link.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            return link;
        var origin = Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri) ? $"{uri.Scheme}://{uri.Authority}" : baseUrl;
        return $"{origin}{(link.StartsWith('/') ? link : "/" + link)}";
    }

    [GeneratedRegex(@"/pages/(\d+)", RegexOptions.IgnoreCase)]
    private static partial Regex ConfluencePageRegex();
}

/// <summary>4. SharePoint / Teams download-and-link provider (no Microsoft Graph write/read required).</summary>
public sealed class SharePointLinkDistributionProvider : IKnowledgeDistributionProvider
{
    public string Type => "sharepoint-link";

    public Task<KnowledgeUpstreamProbe> CheckLatestAsync(
        string systemId,
        string? localVersion,
        string? localSha256,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var browse = config.BrowseUrl ?? config.BaseLocation;
        return Task.FromResult(new KnowledgeUpstreamProbe(
            systemId, Type, "link-only", localVersion, localVersion, localSha256, null, null, browse,
            "SharePoint / Teams uses download-and-link mode. Open the shared folder link or point a shared-folder source at its OneDrive-synced local path."));
    }

    public Task<KnowledgeDistributionDownload> DownloadPackageAsync(
        string systemId,
        KnowledgeDistributionConfig config,
        CancellationToken ct) =>
        Task.FromResult(new KnowledgeDistributionDownload(
            null, null, null,
            "SharePoint link sources are download-and-link only. Open the link in your browser or configure a synced shared-folder source."));
}

/// <summary>5. Generic HTTP/HTTPS static index provider (S3, Azure Blob, Artifactory, internal web server).</summary>
public sealed class HttpIndexDistributionProvider : IKnowledgeDistributionProvider
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
    };

    private readonly IOptions<DojoHostOptions> _hostOptions;
    private readonly HttpClient _http;

    public HttpIndexDistributionProvider(IOptions<DojoHostOptions> hostOptions, HttpClient? customClient = null)
    {
        _hostOptions = hostOptions;
        _http = customClient ?? new HttpClient { Timeout = TimeSpan.FromSeconds(45) };
    }

    public string Type => "http-index";

    public async Task<KnowledgeUpstreamProbe> CheckLatestAsync(
        string systemId,
        string? localVersion,
        string? localSha256,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var pointerName = config.PointerAsset ?? $"{systemId}-latest.json";
        var pointerUrl = $"{config.BaseLocation.TrimEnd('/')}/{pointerName.TrimStart('/')}";
        var (token, username, scheme) = KnowledgeDistributionRegistry.ResolveAuth(_hostOptions.Value.Knowledge, config.AuthProfileRef);

        using var req = new HttpRequestMessage(HttpMethod.Get, pointerUrl);
        KnowledgeDistributionRegistry.ApplyAuthHeader(req, token, username, scheme);

        HttpResponseMessage resp;
        try
        {
            resp = await _http.SendAsync(req, ct);
        }
        catch (Exception ex)
        {
            return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null,
                config.BrowseUrl ?? config.BaseLocation, $"Could not fetch {pointerUrl}: {ex.Message}");
        }

        using (resp)
        {
            if (resp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return new KnowledgeUpstreamProbe(systemId, Type, "auth-required", localVersion, null, null, null, null,
                    config.BrowseUrl ?? config.BaseLocation, $"HTTP index returned {(int)resp.StatusCode}. Configure authProfileRef.");

            if (!resp.IsSuccessStatusCode)
                return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null,
                    config.BrowseUrl ?? config.BaseLocation, $"HTTP index returned {(int)resp.StatusCode} at {pointerUrl}.");

            var pointer = JsonSerializer.Deserialize<PointerMetadata>(await resp.Content.ReadAsStringAsync(ct), JsonOptions);
            if (string.IsNullOrWhiteSpace(pointer?.Version))
                return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null,
                    config.BrowseUrl ?? config.BaseLocation, $"Pointer JSON at {pointerUrl} did not contain a version.");

            var assetUrl = !string.IsNullOrWhiteSpace(pointer.AssetUrl)
                ? pointer.AssetUrl
                : $"{config.BaseLocation.TrimEnd('/')}/{(pointer.AssetFile ?? config.AssetName ?? $"{systemId}-knowledge-workspace.zip").TrimStart('/')}";

            var status = KnowledgeDistributionRegistry.ComputeComparisonStatus(localVersion, pointer.Version, localSha256, pointer.KitSha256);
            return new KnowledgeUpstreamProbe(
                systemId, Type, status, localVersion, pointer.Version, pointer.Sha256, pointer.GeneratedAt, assetUrl,
                config.BrowseUrl ?? config.BaseLocation,
                status == "update-available"
                    ? $"Upstream v{pointer.Version} available at HTTP index."
                    : $"Up to date at v{pointer.Version}.");
        }
    }

    public async Task<KnowledgeDistributionDownload> DownloadPackageAsync(
        string systemId,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var probe = await CheckLatestAsync(systemId, null, null, config, ct);
        if (string.IsNullOrWhiteSpace(probe.DownloadUrl))
            return new KnowledgeDistributionDownload(null, probe.UpstreamSha256, probe.UpstreamVersion, probe.Detail);

        var (token, username, scheme) = KnowledgeDistributionRegistry.ResolveAuth(_hostOptions.Value.Knowledge, config.AuthProfileRef);
        using var req = new HttpRequestMessage(HttpMethod.Get, probe.DownloadUrl);
        KnowledgeDistributionRegistry.ApplyAuthHeader(req, token, username, scheme);
        using var resp = await _http.SendAsync(req, ct);
        if (!resp.IsSuccessStatusCode)
            return new KnowledgeDistributionDownload(null, probe.UpstreamSha256, probe.UpstreamVersion,
                $"HTTP download returned {(int)resp.StatusCode} from {probe.DownloadUrl}.");

        var bytes = await resp.Content.ReadAsByteArrayAsync(ct);
        return new KnowledgeDistributionDownload(bytes, probe.UpstreamSha256, probe.UpstreamVersion, null);
    }
}
