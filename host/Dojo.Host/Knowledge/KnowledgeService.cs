using System.Collections.Concurrent;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Dojo.Host.Events;
using Dojo.Host.Gate;
using Dojo.Host.Options;
using Microsoft.Extensions.Options;

namespace Dojo.Host.Knowledge;

/// <summary>
/// Multi-system Knowledge Base service: manages versioned system context snapshots, KB articles,
/// auto-synthesized cross-system landscapes, per-user freshness tracking, portable Claude-ready ZIP
/// workspace generation, and Gate-enforced draft publication.
/// </summary>
public sealed partial class KnowledgeService
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
    };

    private static readonly (string Name, Regex Pattern)[] SecretPatterns =
    [
        ("Private key block", PrivateKeyRegex()),
        ("AWS access key", AwsKeyRegex()),
        ("GitHub token", GitHubTokenRegex()),
        ("Bearer credential", BearerTokenRegex()),
        ("Connection string password", ConnStringPasswordRegex()),
        ("API secret literal", ApiSecretRegex()),
    ];

    private sealed record UserDownloadReceipt(string Version, string Sha256, string DownloadedAt);

    private sealed record StoredDraft(
        string DraftRef,
        string DraftHash,
        KnowledgeDraftRequest Request,
        KnowledgeDraftValidation Validation,
        string ResourceType,
        string ResourceId,
        string Action,
        string Title,
        string Summary,
        string PreviewMarkdown,
        KnowledgeSystemVersion? PreparedSystemVersion,
        KnowledgeArticle? PreparedArticle);

    private readonly EventRelayHub _eventRelay;
    private readonly KnowledgeDistributionRegistry _distributions;
    private readonly RepositorySource _repositories;
    private readonly string _templatesRoot;
    private readonly string? _registryPath;
    private readonly string? _cachePath;
    private readonly ConcurrentDictionary<string, List<KnowledgeSystemVersion>> _systems = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, KnowledgeDistributionConfig> _distributionOverrides = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, KnowledgeArticle> _articles = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, KnowledgeWorkspace> _workspaces = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, ConcurrentDictionary<string, UserDownloadReceipt>> _downloadLedger = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, StoredDraft> _drafts = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, (string Title, string BodyMarkdown, IReadOnlyList<string> TargetSystems, string ApprovedAt)> _intents = new(StringComparer.Ordinal);
    private readonly object _mutationLock = new();
    private int _draftSeq;

    public KnowledgeService(
        IHostEnvironment env,
        IOptions<DojoHostOptions> hostOptions,
        EventRelayHub eventRelay,
        KnowledgeDistributionRegistry distributions,
        RepositorySource repositories)
    {
        _eventRelay = eventRelay;
        _distributions = distributions;
        _repositories = repositories;
        var opts = hostOptions.Value;
        var kbOpts = opts.Knowledge;
        _templatesRoot = ResolvePath(env.ContentRootPath, kbOpts.TemplatesRootPath ?? "../../knowledge");
        _registryPath = DojoDataPaths.ResolveContextRegistryPath(opts, env);
        _cachePath = DojoDataPaths.ResolveContextCachePath(opts, env);

        if (!string.IsNullOrWhiteSpace(kbOpts.CatalogPath))
        {
            var catalogPath = ResolvePath(env.ContentRootPath, kbOpts.CatalogPath);
            if (Directory.Exists(catalogPath))
            {
                LoadFixtures(catalogPath);
            }
        }
        else if (!string.IsNullOrWhiteSpace(kbOpts.SampleFixturesPath))
        {
            var fixturesPath = ResolvePath(env.ContentRootPath, kbOpts.SampleFixturesPath);
            if (Directory.Exists(fixturesPath))
            {
                LoadFixtures(fixturesPath);
            }
        }

        if (!string.IsNullOrWhiteSpace(kbOpts.ContextPath))
        {
            var contextPath = ResolvePath(env.ContentRootPath, kbOpts.ContextPath);
            if (Directory.Exists(contextPath))
            {
                LoadContextFolders(contextPath);
            }
        }

        if (!string.IsNullOrWhiteSpace(_cachePath) && Directory.Exists(_cachePath))
        {
            LoadCachedSources(_cachePath);
        }

        if (!string.IsNullOrWhiteSpace(_registryPath) && File.Exists(_registryPath))
        {
            LoadRuntimeRegistry(_registryPath);
        }

        if (_systems.ContainsKey("dojo") && !_workspaces.ContainsKey("ws-dojo-platform"))
        {
            _workspaces["ws-dojo-platform"] = new KnowledgeWorkspace(
                "ws-dojo-platform",
                "Dojo Platform Knowledge Base",
                "Bundled context kit for querying Dojo capabilities, architecture, and known gaps in Claude.",
                ["dojo"],
                _articles.ContainsKey("dojo-release-and-packaging-guide") ? ["dojo-release-and-packaging-guide"] : [],
                "https://github.com/satish-krishna/dojo/releases/latest",
                0,
                DateTimeOffset.UtcNow.ToString("O"));
        }
    }

    public KnowledgeOverviewResponse GetOverview(string userSubject)
    {
        var userDownloads = _downloadLedger.GetValueOrDefault(userSubject);
        var summaries = new List<KnowledgeSystemSummary>();
        var latestVersions = new List<KnowledgeSystemVersion>();

        foreach (var kv in _systems.OrderBy(k => k.Key, StringComparer.Ordinal))
        {
            List<KnowledgeSystemVersion> versions;
            lock (_mutationLock)
            {
                versions = [.. kv.Value];
            }
            if (versions.Count == 0) continue;

            var ordered = versions.OrderBy(v => v.Version, Comparer<string>.Create(CompareSemVer)).ToList();
            var latest = ordered[^1];
            var distribution = EffectiveDistribution(latest);
            latestVersions.Add(latest with { Distribution = distribution });

            UserDownloadReceipt? receipt = null;
            userDownloads?.TryGetValue(latest.SystemId, out receipt);
            var updateAvailable = receipt is not null && !string.Equals(receipt.Sha256, latest.Sha256, StringComparison.Ordinal);

            summaries.Add(new KnowledgeSystemSummary(
                latest.SystemId,
                latest.Name,
                latest.Owner,
                latest.Domain,
                latest.Summary,
                latest.Version,
                ordered.Select(v => v.Version).ToList(),
                latest.Sha256,
                latest.GeneratedAt,
                latest.FreshnessSlaDays,
                latest.SharePointUrl ?? distribution?.BrowseUrl,
                latest.Tags,
                latest.Capabilities.Count,
                latest.KnownGaps.Count,
                latest.Screenshots.Count,
                receipt?.Version,
                receipt?.DownloadedAt,
                updateAvailable,
                distribution));
        }

        var summaryById = summaries.ToDictionary(s => s.SystemId, StringComparer.Ordinal);
        var workspaces = _workspaces.Values
            .OrderBy(w => w.Name, StringComparer.OrdinalIgnoreCase)
            .Select(w => w with
            {
                OutdatedSystemCount = w.SystemIds.Count(id => summaryById.TryGetValue(id, out var s) && s.UpdateAvailable),
            })
            .ToList();

        var articles = _articles.Values.OrderByDescending(a => a.UpdatedAt, StringComparer.Ordinal).ToList();
        var landscape = SynthesizeLandscape(latestVersions);
        var outdatedCount = summaries.Count(s => s.UpdateAvailable);

        return new KnowledgeOverviewResponse(summaries, workspaces, articles, landscape, outdatedCount);
    }

    public KnowledgeSystemDetailResponse? GetSystem(string systemId, string? version, string userSubject)
    {
        if (!_systems.TryGetValue(systemId, out var raw)) return null;
        List<KnowledgeSystemVersion> ordered;
        lock (_mutationLock)
        {
            ordered = raw.OrderBy(v => v.Version, Comparer<string>.Create(CompareSemVer)).ToList();
        }
        if (ordered.Count == 0) return null;

        var selected = string.IsNullOrWhiteSpace(version)
            ? ordered[^1]
            : ordered.FirstOrDefault(v => string.Equals(v.Version, version, StringComparison.Ordinal));
        if (selected is null) return null;
        selected = selected with { Distribution = EffectiveDistribution(selected) };

        var latest = ordered[^1];
        UserDownloadReceipt? receipt = null;
        _downloadLedger.GetValueOrDefault(userSubject)?.TryGetValue(systemId, out receipt);
        var updateAvailable = receipt is not null && !string.Equals(receipt.Sha256, latest.Sha256, StringComparison.Ordinal);

        return new KnowledgeSystemDetailResponse(
            selected,
            ordered.Select(v => v.Version).ToList(),
            receipt?.Version,
            updateAvailable);
    }

    public (KnowledgeSystemSummary? Summary, string? Error) RegisterRuntimeSource(KnowledgeRegisterSourceRequest request)
    {
        var systemId = (request.SystemId ?? string.Empty).Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(systemId) || systemId.Length < 2 || !string.Equals(Slugify(systemId), systemId, StringComparison.Ordinal))
            return (null, "systemId must be a lowercase kebab-case slug (for example billing-core).");
        if (string.IsNullOrWhiteSpace(request.Name))
            return (null, "name is required.");

        var (normalizedDist, distError) = KnowledgeDistributionRegistry.Validate(request.Distribution);
        if (distError is not null || normalizedDist is null)
            return (null, distError ?? "Invalid distribution configuration.");
        if (normalizedDist.Type == RepositorySource.Type && _repositories.Refusal(normalizedDist) is { } refusal)
            return (null, refusal);

        var version = string.IsNullOrWhiteSpace(request.Version) ? "0.0.0" : request.Version.Trim();
        var summaryText = string.IsNullOrWhiteSpace(request.Summary)
            ? $"Registered {request.Name.Trim()} from {normalizedDist.Type} ({normalizedDist.BaseLocation}). Pull latest to populate full context."
            : request.Summary.Trim();

        var findings = new List<string>();
        ScanSecrets($"{request.Name}\n{summaryText}", systemId, findings);
        if (findings.Count > 0)
            return (null, $"Refused to register source: {string.Join("; ", findings)}");

        _distributionOverrides[systemId] = normalizedDist;

        var list = _systems.GetOrAdd(systemId, _ => []);
        lock (_mutationLock)
        {
            if (list.Count == 0)
            {
                var now = DateTimeOffset.UtcNow.ToString("O");
                var md = new Dictionary<string, string>(StringComparer.Ordinal)
                {
                    ["overview.md"] = $"# {request.Name.Trim()}\n\n{summaryText}\n",
                    ["capabilities.md"] = $"# {request.Name.Trim()} — Capabilities\n\nPull the latest package from `{normalizedDist.Type}` to populate extracted capabilities.\n",
                    ["workflows.md"] = $"# {request.Name.Trim()} — Workflows\n\nPending first upstream pull.\n",
                    ["data-and-concepts.md"] = $"# {request.Name.Trim()} — Data & Concepts\n\nPending first upstream pull.\n",
                    ["integrations.md"] = $"# {request.Name.Trim()} — Integrations\n\nPending first upstream pull.\n",
                    ["constraints-and-gaps.md"] = $"# {request.Name.Trim()} — Constraints & Gaps\n\nPending first upstream pull.\n",
                    ["changelog.md"] = $"# {request.Name.Trim()} — Changelog\n\nRegistered at runtime via `{normalizedDist.Type}`.\n",
                };
                list.Add(new KnowledgeSystemVersion(
                    systemId,
                    request.Name.Trim(),
                    version,
                    string.IsNullOrWhiteSpace(request.Owner) ? "System Owner" : request.Owner.Trim(),
                    string.IsNullOrWhiteSpace(request.Domain) ? "General" : request.Domain.Trim(),
                    summaryText,
                    request.Tags is { Count: > 0 } ? request.Tags : [normalizedDist.Type],
                    null,
                    now,
                    30,
                    normalizedDist.BrowseUrl ?? (normalizedDist.Type == "sharepoint-link" ? normalizedDist.BaseLocation : null),
                    ComputeSha256($"{systemId}:{version}:{summaryText}:{normalizedDist.Type}:{normalizedDist.BaseLocation}"),
                    [],
                    [],
                    [],
                    [],
                    [],
                    md,
                    new Dictionary<string, byte[]>(),
                    normalizedDist));
            }
            else
            {
                var latestItem = list.OrderBy(v => v.Version, Comparer<string>.Create(CompareSemVer)).Last();
                var idx = list.FindIndex(v => string.Equals(v.Version, latestItem.Version, StringComparison.Ordinal));
                if (idx >= 0)
                {
                    list[idx] = latestItem with
                    {
                        Distribution = normalizedDist,
                        SharePointUrl = normalizedDist.BrowseUrl ?? latestItem.SharePointUrl,
                    };
                }
            }
        }

        PersistRuntimeRegistry();
        if (normalizedDist.Type == RepositorySource.Type) LoadRepositoryCheckout(systemId, normalizedDist);

        var summary = GetOverview("anonymous").Systems.FirstOrDefault(s => s.SystemId == systemId);
        return (summary, null);
    }

    public (KnowledgeDistributionConfig? Config, string? Error) UpdateSystemDistribution(
        string systemId,
        KnowledgeDistributionConfig config)
    {
        if (!_systems.ContainsKey(systemId))
            return (null, $"System '{systemId}' was not found.");

        var (normalized, error) = KnowledgeDistributionRegistry.Validate(config);
        if (error is not null || normalized is null)
            return (null, error ?? "Invalid distribution configuration.");
        if (normalized.Type == RepositorySource.Type && _repositories.Refusal(normalized) is { } refusal)
            return (null, refusal);

        _distributionOverrides[systemId] = normalized;
        PersistRuntimeRegistry();
        return (normalized, null);
    }

    public async Task<KnowledgeUpstreamProbe> CheckUpstreamAsync(string systemId, CancellationToken ct)
    {
        if (!_systems.TryGetValue(systemId, out var versions) || versions.Count == 0)
        {
            return new KnowledgeUpstreamProbe(systemId, "none", "unreachable", null, null, null, null, null, null,
                $"System '{systemId}' is not registered.");
        }

        KnowledgeSystemVersion latest;
        lock (_mutationLock)
        {
            latest = versions.OrderBy(v => v.Version, Comparer<string>.Create(CompareSemVer)).Last();
        }

        var dist = EffectiveDistribution(latest);
        if (dist is null)
        {
            return new KnowledgeUpstreamProbe(systemId, "none", "link-only", latest.Version, latest.Version, latest.Sha256,
                latest.GeneratedAt, null, latest.SharePointUrl,
                "No upstream distribution source is configured for this system.");
        }

        var provider = _distributions.Resolve(dist.Type);
        if (provider is null)
        {
            return new KnowledgeUpstreamProbe(systemId, dist.Type, "unreachable", latest.Version, null, null, null, null,
                dist.BrowseUrl, $"Distribution provider '{dist.Type}' is not registered.");
        }

        return await provider.CheckLatestAsync(systemId, latest.Version, latest.Sha256, dist, ct);
    }

    public async Task<IReadOnlyList<KnowledgeUpstreamProbe>> CheckAllUpstreamAsync(CancellationToken ct)
    {
        var ids = _systems.Keys.OrderBy(k => k, StringComparer.Ordinal).ToList();
        var results = new List<KnowledgeUpstreamProbe>(ids.Count);
        foreach (var id in ids)
        {
            results.Add(await CheckUpstreamAsync(id, ct));
        }
        return results;
    }

    public async Task<(KnowledgePullResult? Result, string? Error)> PullUpstreamAsync(string systemId, CancellationToken ct)
    {
        if (!_systems.TryGetValue(systemId, out var versions) || versions.Count == 0)
            return (null, $"System '{systemId}' is not registered.");

        KnowledgeSystemVersion latest;
        lock (_mutationLock)
        {
            latest = versions.OrderBy(v => v.Version, Comparer<string>.Create(CompareSemVer)).Last();
        }

        var dist = EffectiveDistribution(latest);
        if (dist is null)
            return (null, $"No upstream distribution source is configured for '{systemId}'.");
        if (dist.Type == RepositorySource.Type)
            return await PullRepositoryAsync(systemId, dist, ct);

        var provider = _distributions.Resolve(dist.Type);
        if (provider is null)
            return (null, $"Distribution provider '{dist.Type}' is not registered.");

        var download = await provider.DownloadPackageAsync(systemId, dist, ct);
        if (download.Error is not null || download.ZipBytes is null)
            return (null, download.Error ?? "Upstream download failed.");

        var actualZipSha = Convert.ToHexString(SHA256.HashData(download.ZipBytes)).ToLowerInvariant();
        if (!string.IsNullOrWhiteSpace(download.ExpectedSha256) &&
            !string.Equals(actualZipSha, download.ExpectedSha256, StringComparison.OrdinalIgnoreCase))
        {
            return (null, $"SHA-256 mismatch on downloaded package for '{systemId}': expected {download.ExpectedSha256}, got {actualZipSha}.");
        }

        var tempExtract = Path.Combine(Path.GetTempPath(), $"dojo-kb-pull-{systemId}-{Guid.NewGuid():N}");
        try
        {
            ExtractZipSafely(download.ZipBytes, tempExtract);
            var kitDir = LocateKitDirectory(tempExtract, systemId);
            if (kitDir is null)
                return (null, $"Downloaded archive for '{systemId}' did not contain a context folder (overview.md) or a kit (manifest.json and capabilities.json).");

            var loaded = LoadSystemVersionFromFolder(kitDir);
            if (loaded is null)
                return (null, $"Could not parse extracted Knowledge Base kit for '{systemId}'.");

            loaded = loaded with { Distribution = dist };

            if (!string.IsNullOrWhiteSpace(_cachePath))
            {
                var cachedTarget = Path.Combine(_cachePath, loaded.SystemId, loaded.Version);
                CopyDirectoryOverwrite(kitDir, cachedTarget);
            }

            var targetList = _systems.GetOrAdd(loaded.SystemId, _ => []);
            lock (_mutationLock)
            {
                targetList.RemoveAll(v => string.Equals(v.Version, loaded.Version, StringComparison.Ordinal) ||
                                          string.Equals(v.Version, "0.0.0", StringComparison.Ordinal));
                targetList.Add(loaded);
            }

            _eventRelay.Publish(new ServerEventEnvelope(
                Type: "knowledge.version.pulled",
                SourceModule: "knowledge",
                Payload: new { systemId = loaded.SystemId, version = loaded.Version, provider = dist.Type },
                Notification: new ServerEventNotification(
                    Title: $"{loaded.Name} updated to v{loaded.Version}",
                    Detail: $"Pulled verified Knowledge Base package from {dist.Type}.",
                    Severity: "success",
                    ActionIntent: new ServerNavIntent("module", ModuleId: "knowledge"))));

            return (
                new KnowledgePullResult(
                    loaded.SystemId,
                    dist.Type,
                    true,
                    loaded.Version,
                    loaded.Sha256,
                    $"Pulled and verified {loaded.Name} v{loaded.Version} from {dist.Type}."),
                null);
        }
        finally
        {
            try { if (Directory.Exists(tempExtract)) Directory.Delete(tempExtract, recursive: true); } catch { }
        }
    }

    /// <summary>
    /// Pulls a <c>repository</c> source: syncs its working tree (clone or fetch, or a local folder as it is) and reads
    /// the repository's context folder, <c>intent/&lt;system&gt;/context/&lt;systemId&gt;/</c>, as it is.
    /// </summary>
    private async Task<(KnowledgePullResult? Result, string? Error)> PullRepositoryAsync(
        string systemId, KnowledgeDistributionConfig dist, CancellationToken ct)
    {
        var (checkout, syncError) = await _repositories.SyncAsync(systemId, dist, ct);
        if (checkout is null) return (null, syncError ?? "The repository could not be synced.");

        var (loaded, loadError) = LoadRepositoryCheckout(systemId, dist, checkout);
        if (loaded is null) return (null, loadError);

        var at = checkout.Head is { Length: > 12 } head ? head[..12] : checkout.Head ?? "its working tree";
        _eventRelay.Publish(new ServerEventEnvelope(
            Type: "knowledge.version.pulled",
            SourceModule: "knowledge",
            Payload: new { systemId = loaded.SystemId, version = loaded.Version, provider = dist.Type },
            Notification: new ServerEventNotification(
                Title: $"{loaded.Name} updated to v{loaded.Version}",
                Detail: $"Read the context folder of the repository at {at}.",
                Severity: "success",
                ActionIntent: new ServerNavIntent("module", ModuleId: "knowledge"))));

        return (
            new KnowledgePullResult(loaded.SystemId, dist.Type, true, loaded.Version, loaded.Sha256,
                $"Read {loaded.Name} v{loaded.Version} from the repository at {at}."),
            null);
    }

    /// <summary>
    /// Loads the context folder of a repository source's working tree as the system's version, replacing the placeholder
    /// a registration adds. Without a checkout, it reads the one an earlier pull left, so a restart shows the docs again.
    /// </summary>
    private (KnowledgeSystemVersion? Loaded, string? Error) LoadRepositoryCheckout(
        string systemId, KnowledgeDistributionConfig dist, RepositoryCheckout? checkout = null)
    {
        checkout ??= _repositories.Existing(systemId, dist);
        if (checkout is null) return (null, "The repository has not been pulled yet.");

        var folder = RepositorySource.FindContextFolder(checkout.Root, systemId);
        if (folder is null)
        {
            return (null,
                $"The repository has no context folder for '{systemId}' yet (intent/<system>/context/{systemId}/). Build it with the hoshin context skill, then pull again.");
        }

        var context = ContextFolderReader.Read(folder, out var errors);
        if (context is null)
            return (null, $"The context folder {Path.GetRelativePath(checkout.Root, folder)} cannot be read: {string.Join("; ", errors)}");

        var loaded = LoadSystemVersionFromContextFolder(folder);
        if (loaded is null) return (null, "The context folder could not be read.");
        if (!string.Equals(loaded.SystemId, systemId, StringComparison.Ordinal))
            return (null, $"The context folder names repository '{loaded.SystemId}' in its front matter, not '{systemId}'.");
        loaded = loaded with { Distribution = dist };

        var list = _systems.GetOrAdd(systemId, _ => []);
        lock (_mutationLock)
        {
            list.RemoveAll(v => string.Equals(v.Version, loaded.Version, StringComparison.Ordinal) ||
                                string.Equals(v.Version, "0.0.0", StringComparison.Ordinal));
            list.Add(loaded);
        }
        return (loaded, null);
    }

    public (byte[] Bytes, string ContentType)? GetScreenshot(string systemId, string fileName, string? version)
    {
        if (string.IsNullOrWhiteSpace(fileName) || fileName.Contains("..") || fileName.Contains('/') || fileName.Contains('\\'))
            return null;

        var detail = GetSystem(systemId, version, string.Empty);
        if (detail is null) return null;

        var key = $"screenshots/{fileName}";
        if (!detail.Current.BinaryAssets.TryGetValue(key, out var bytes)) return null;

        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        var contentType = ext switch
        {
            ".svg" => "image/svg+xml",
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            _ => "application/octet-stream",
        };
        return (bytes, contentType);
    }

    public KnowledgeDiffResponse? DiffVersions(string systemId, string? fromVersion, string? toVersion)
    {
        if (!_systems.TryGetValue(systemId, out var raw)) return null;
        List<KnowledgeSystemVersion> ordered;
        lock (_mutationLock)
        {
            ordered = raw.OrderBy(v => v.Version, Comparer<string>.Create(CompareSemVer)).ToList();
        }
        if (ordered.Count == 0) return null;

        var to = string.IsNullOrWhiteSpace(toVersion)
            ? ordered[^1]
            : ordered.FirstOrDefault(v => v.Version == toVersion);
        var from = string.IsNullOrWhiteSpace(fromVersion)
            ? (ordered.Count >= 2 ? ordered[^2] : ordered[0])
            : ordered.FirstOrDefault(v => v.Version == fromVersion);

        if (from is null || to is null) return null;

        var fromCaps = from.Capabilities.ToDictionary(c => c.Id, StringComparer.Ordinal);
        var toCaps = to.Capabilities.ToDictionary(c => c.Id, StringComparer.Ordinal);
        var fromGaps = from.KnownGaps.ToDictionary(g => g.Id, StringComparer.Ordinal);
        var toGaps = to.KnownGaps.ToDictionary(g => g.Id, StringComparer.Ordinal);

        var addedCaps = to.Capabilities.Where(c => !fromCaps.ContainsKey(c.Id)).ToList();
        var removedCaps = from.Capabilities.Where(c => !toCaps.ContainsKey(c.Id)).ToList();
        var changedCaps = new List<KnowledgeCapabilityChange>();
        foreach (var next in to.Capabilities)
        {
            if (fromCaps.TryGetValue(next.Id, out var prev) &&
                (!string.Equals(prev.Summary, next.Summary, StringComparison.Ordinal) ||
                 !prev.Limits.SequenceEqual(next.Limits) ||
                 !prev.Rules.SequenceEqual(next.Rules) ||
                 !string.Equals(prev.Status, next.Status, StringComparison.Ordinal)))
            {
                changedCaps.Add(new KnowledgeCapabilityChange(next.Id, next.Name, prev.Summary, next.Summary, prev.Limits, next.Limits));
            }
        }

        var closedGaps = from.KnownGaps.Where(g => !toGaps.ContainsKey(g.Id)).ToList();
        var addedGaps = to.KnownGaps.Where(g => !fromGaps.ContainsKey(g.Id)).ToList();
        var changelog = to.MarkdownFiles.GetValueOrDefault("changelog.md") ?? string.Empty;

        return new KnowledgeDiffResponse(
            systemId,
            from.Version,
            to.Version,
            addedCaps,
            changedCaps,
            removedCaps,
            closedGaps,
            addedGaps,
            changelog);
    }

    public KnowledgeSearchResponse Search(string query, IReadOnlyList<string>? systemFilter)
    {
        var q = (query ?? string.Empty).Trim();
        var filterSet = systemFilter is { Count: > 0 }
            ? new HashSet<string>(systemFilter, StringComparer.OrdinalIgnoreCase)
            : null;
        var hits = new List<KnowledgeSearchHit>();

        foreach (var latest in GetLatestSystemVersions())
        {
            if (filterSet is not null && !filterSet.Contains(latest.SystemId)) continue;

            foreach (var cap in latest.Capabilities)
            {
                if (Matches(q, cap.Id, cap.Name, cap.Domain, cap.Summary, string.Join(' ', cap.Rules), string.Join(' ', cap.Limits)))
                {
                    hits.Add(new KnowledgeSearchHit("capability", cap.Id, cap.Name, latest.SystemId, latest.Name, cap.Status, cap.Summary));
                }
            }

            foreach (var gap in latest.KnownGaps)
            {
                if (Matches(q, gap.Id, gap.Name, gap.Summary, gap.Workaround ?? string.Empty))
                {
                    hits.Add(new KnowledgeSearchHit("gap", gap.Id, gap.Name, latest.SystemId, latest.Name, "known-gap", gap.Summary));
                }
            }

            foreach (var concept in latest.Concepts)
            {
                if (Matches(q, concept.Name, concept.Identifier ?? string.Empty, concept.Definition))
                {
                    hits.Add(new KnowledgeSearchHit("concept", concept.Name, concept.Name, latest.SystemId, latest.Name, concept.Identifier, concept.Definition));
                }
            }
        }

        foreach (var article in _articles.Values)
        {
            if (filterSet is not null && !article.RelatedSystems.Any(s => filterSet.Contains(s))) continue;
            if (Matches(q, article.ArticleId, article.Title, article.Category, article.Summary, article.BodyMarkdown))
            {
                hits.Add(new KnowledgeSearchHit("article", article.ArticleId, article.Title, "kb-articles", article.Category, article.Version, article.Summary));
            }
        }

        return new KnowledgeSearchResponse(q, hits.Count, hits);
    }

    public KnowledgeLandscape GetLandscape(IReadOnlyList<string>? systemFilter = null)
    {
        var versions = GetLatestSystemVersions();
        if (systemFilter is { Count: > 0 })
        {
            var set = new HashSet<string>(systemFilter, StringComparer.OrdinalIgnoreCase);
            versions = versions.Where(v => set.Contains(v.SystemId)).ToList();
        }
        return SynthesizeLandscape(versions);
    }

    public KnowledgeFreshnessResponse CheckFreshness(KnowledgeFreshnessRequest request)
    {
        var latestById = GetLatestSystemVersions().ToDictionary(v => v.SystemId, StringComparer.Ordinal);
        var items = new List<KnowledgeFreshnessItem>();

        foreach (var local in request.Systems)
        {
            if (!latestById.TryGetValue(local.SystemId, out var latest))
            {
                items.Add(new KnowledgeFreshnessItem(
                    local.SystemId,
                    local.SystemId,
                    "unknown",
                    local.Version,
                    null,
                    null,
                    null,
                    "System is not registered in this Knowledge Base."));
                continue;
            }

            var isCurrent = !string.IsNullOrWhiteSpace(local.Sha256)
                ? string.Equals(local.Sha256, latest.Sha256, StringComparison.OrdinalIgnoreCase)
                : string.Equals(local.Version, latest.Version, StringComparison.Ordinal);

            items.Add(new KnowledgeFreshnessItem(
                latest.SystemId,
                latest.Name,
                isCurrent ? "current" : "outdated",
                local.Version,
                latest.Version,
                latest.Sha256,
                latest.SharePointUrl,
                isCurrent
                    ? $"Up to date at v{latest.Version}."
                    : $"Update available: local v{local.Version} -> latest v{latest.Version}."));
        }

        var outdatedCount = items.Count(i => i.Status == "outdated");
        return new KnowledgeFreshnessResponse(outdatedCount > 0, outdatedCount, items);
    }

    public (byte[] ZipBytes, string FileName)? BuildDownloadBundle(
        KnowledgeBundleRequest request,
        string userSubject,
        string portalBaseUrl)
    {
        var latestById = GetLatestSystemVersions().ToDictionary(v => v.SystemId, StringComparer.Ordinal);
        var selectedSystems = request.SystemIds
            .Distinct(StringComparer.Ordinal)
            .Where(id => latestById.ContainsKey(id))
            .Select(id => latestById[id])
            .ToList();

        if (selectedSystems.Count == 0) return null;

        var selectedArticles = (request.ArticleIds ?? [])
            .Distinct(StringComparer.Ordinal)
            .Where(id => _articles.ContainsKey(id))
            .Select(id => _articles[id])
            .ToList();

        var workspaceName = string.IsNullOrWhiteSpace(request.WorkspaceName)
            ? (selectedSystems.Count == 1 ? selectedSystems[0].Name : "Multi-System Knowledge Workspace")
            : request.WorkspaceName.Trim();

        var now = DateTimeOffset.UtcNow.ToString("O");
        var landscape = selectedSystems.Count > 1 ? SynthesizeLandscape(selectedSystems) : null;

        var manifestObj = new
        {
            schemaVersion = 1,
            workspaceName,
            generatedAt = now,
            portalUrl = portalBaseUrl,
            freshnessEndpoint = $"{portalBaseUrl.TrimEnd('/')}/api/modules/knowledge/freshness",
            systems = selectedSystems.Select(s => new
            {
                systemId = s.SystemId,
                name = s.Name,
                version = s.Version,
                sha256 = s.Sha256,
                generatedAt = s.GeneratedAt,
                freshnessSlaDays = s.FreshnessSlaDays,
                sharePointUrl = s.SharePointUrl,
            }),
            articles = selectedArticles.Select(a => new
            {
                articleId = a.ArticleId,
                title = a.Title,
                version = a.Version,
                sha256 = a.Sha256,
            }),
        };

        using var ms = new MemoryStream();
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            // 1. workspace-manifest.json
            WriteTextEntry(zip, "workspace-manifest.json", JsonSerializer.Serialize(manifestObj, JsonOptions));

            // 2. CLAUDE.md
            WriteTextEntry(zip, "CLAUDE.md", ReadTemplateFile("templates/CLAUDE.md", DefaultClaudeMd()));

            // 3. Bundled consumer Claude skills (.claude/skills/*)
            var consumerSkillsDir = Path.Combine(_templatesRoot, "skills", "consumer");
            if (Directory.Exists(consumerSkillsDir))
            {
                foreach (var file in Directory.EnumerateFiles(consumerSkillsDir, "*", SearchOption.AllDirectories))
                {
                    var rel = Path.GetRelativePath(consumerSkillsDir, file).Replace('\\', '/');
                    WriteTextEntry(zip, $".claude/skills/{rel}", File.ReadAllText(file));
                }
            }

            // 4. Systems folders
            foreach (var sys in selectedSystems)
            {
                var prefix = $"systems/{sys.SystemId}";
                WriteTextEntry(zip, $"{prefix}/manifest.json", JsonSerializer.Serialize(new
                {
                    schemaVersion = 1,
                    systemId = sys.SystemId,
                    name = sys.Name,
                    version = sys.Version,
                    owner = sys.Owner,
                    domain = sys.Domain,
                    summary = sys.Summary,
                    tags = sys.Tags,
                    sourceCommit = sys.SourceCommit,
                    generatedAt = sys.GeneratedAt,
                    freshnessSlaDays = sys.FreshnessSlaDays,
                    sharePointUrl = sys.SharePointUrl,
                    sha256 = sys.Sha256,
                    screenshots = sys.Screenshots,
                }, JsonOptions));

                WriteTextEntry(zip, $"{prefix}/capabilities.json", JsonSerializer.Serialize(new
                {
                    schemaVersion = 1,
                    systemId = sys.SystemId,
                    version = sys.Version,
                    capabilities = sys.Capabilities,
                    knownGaps = sys.KnownGaps,
                    integrations = sys.Integrations,
                    concepts = sys.Concepts,
                }, JsonOptions));

                foreach (var md in sys.MarkdownFiles)
                {
                    WriteTextEntry(zip, $"{prefix}/{md.Key}", md.Value);
                }

                foreach (var asset in sys.BinaryAssets)
                {
                    WriteBinaryEntry(zip, $"{prefix}/{asset.Key}", asset.Value);
                }
            }

            // 5. Auto-synthesized cross-system landscape & shared concepts
            if (landscape is not null)
            {
                WriteTextEntry(zip, "cross-system/landscape.md", landscape.LandscapeMarkdown);
                WriteTextEntry(zip, "cross-system/shared-concepts.md", landscape.SharedConceptsMarkdown);
            }

            // 6. Selected KB articles
            foreach (var article in selectedArticles)
            {
                WriteTextEntry(zip, $"articles/{article.ArticleId}.md", article.BodyMarkdown);
            }

            // 7. Self-contained offline viewer (index.html)
            WriteTextEntry(zip, "index.html", BuildOfflineViewerHtml(workspaceName, now, selectedSystems, landscape, selectedArticles));
        }

        // Record per-user download receipts for automatic update detection.
        var userMap = _downloadLedger.GetOrAdd(userSubject, _ => new ConcurrentDictionary<string, UserDownloadReceipt>(StringComparer.Ordinal));
        foreach (var sys in selectedSystems)
        {
            userMap[sys.SystemId] = new UserDownloadReceipt(sys.Version, sys.Sha256, now);
        }

        var slug = Slugify(workspaceName);
        return (ms.ToArray(), $"{slug}-knowledge-kit.zip");
    }

    public KnowledgeWorkspace SaveWorkspace(KnowledgeWorkspaceCreateRequest request)
    {
        var id = $"ws-{Slugify(request.Name)}-{Guid.NewGuid().ToString("N")[..6]}";
        var workspace = new KnowledgeWorkspace(
            id,
            request.Name.Trim(),
            request.Description?.Trim() ?? string.Empty,
            request.SystemIds.Distinct(StringComparer.Ordinal).ToList(),
            (request.ArticleIds ?? []).Distinct(StringComparer.Ordinal).ToList(),
            string.IsNullOrWhiteSpace(request.SharePointUrl) ? null : request.SharePointUrl.Trim(),
            0,
            DateTimeOffset.UtcNow.ToString("O"));
        _workspaces[id] = workspace;
        return workspace;
    }

    /// <summary>Records a historical download receipt for a user (useful for tests and local demos).</summary>
    public void RecordUserDownload(string userSubject, string systemId, string version)
    {
        var detail = GetSystem(systemId, version, userSubject);
        if (detail is null) return;
        var userMap = _downloadLedger.GetOrAdd(userSubject, _ => new ConcurrentDictionary<string, UserDownloadReceipt>(StringComparer.Ordinal));
        userMap[systemId] = new UserDownloadReceipt(detail.Current.Version, detail.Current.Sha256, DateTimeOffset.UtcNow.ToString("O"));
    }

    public (KnowledgeDraftResponse? Draft, string? Error) CreateDraft(KnowledgeDraftRequest request)
    {
        var errors = new List<string>();
        var warnings = new List<string>();

        if (string.IsNullOrWhiteSpace(request.SystemId))
            errors.Add("systemId is required.");

        var allText = new StringBuilder();
        allText.AppendLine(request.Summary ?? string.Empty);
        allText.AppendLine(request.BodyMarkdown ?? string.Empty);
        if (request.Files is not null)
        {
            foreach (var kv in request.Files)
            {
                ScanSecrets(kv.Value, kv.Key, errors);
                allText.AppendLine(kv.Value);
            }
        }
        ScanSecrets(request.Summary ?? string.Empty, "summary", errors);
        ScanSecrets(request.BodyMarkdown ?? string.Empty, "bodyMarkdown", errors);

        var estimatedTokens = Math.Max(1, allText.Length / 4);
        if (estimatedTokens > 25000)
        {
            warnings.Add($"Estimated token size ({estimatedTokens}) exceeds recommended 25,000 token budget.");
        }

        if (errors.Count > 0)
        {
            return (null, string.Join(" ", errors));
        }

        var draftRef = $"kb-draft-{Interlocked.Increment(ref _draftSeq)}";
        var now = DateTimeOffset.UtcNow.ToString("O");
        KnowledgeSystemVersion? preparedVersion = null;
        KnowledgeArticle? preparedArticle = null;
        string resourceType;
        string resourceId;
        string action;
        string title;
        string summary;
        string previewMd;

        switch (request.Kind)
        {
            case "system-register":
            case "system-version":
            {
                var version = string.IsNullOrWhiteSpace(request.Version) ? "1.0.0" : request.Version.Trim();
                var name = string.IsNullOrWhiteSpace(request.Name) ? request.SystemId : request.Name.Trim();
                var owner = string.IsNullOrWhiteSpace(request.Owner) ? "System Team" : request.Owner.Trim();
                var domain = string.IsNullOrWhiteSpace(request.Domain) ? "General" : request.Domain.Trim();
                var sysSummary = string.IsNullOrWhiteSpace(request.Summary) ? $"Knowledge context for {name}." : request.Summary.Trim();

                var mdFiles = new Dictionary<string, string>(StringComparer.Ordinal)
                {
                    ["overview.md"] = request.Files?.GetValueOrDefault("overview.md") ?? $"# {name}\n\n{sysSummary}\n",
                    ["capabilities.md"] = request.Files?.GetValueOrDefault("capabilities.md") ?? "# Capabilities\n\nDocumented via Knowledge Base draft.\n",
                    ["workflows.md"] = request.Files?.GetValueOrDefault("workflows.md") ?? "# Workflows\n\nNo workflows documented yet.\n",
                    ["data-and-concepts.md"] = request.Files?.GetValueOrDefault("data-and-concepts.md") ?? "# Data and Concepts\n\nNo glossary entries yet.\n",
                    ["integrations.md"] = request.Files?.GetValueOrDefault("integrations.md") ?? "# Integrations\n\nNo integrations declared yet.\n",
                    ["constraints-and-gaps.md"] = request.Files?.GetValueOrDefault("constraints-and-gaps.md") ?? "# Constraints and Known Gaps\n\nNone recorded yet.\n",
                    ["changelog.md"] = request.Files?.GetValueOrDefault("changelog.md") ?? $"# Changelog\n\n## {version}\n\n- {sysSummary}\n",
                };

                var parsedCaps = TryParseCapabilitiesJson(request.Files?.GetValueOrDefault("capabilities.json"));
                var parsedScreenshots = TryParseScreenshotsFromManifest(request.Files?.GetValueOrDefault("manifest.json"));

                // A draft that carries a repository's context folder as it is: read its tables, keep its own files.
                var contextDraft = ReadContextDraft(request.Files);
                if (contextDraft is not null)
                {
                    parsedCaps = (contextDraft.Capabilities.ToList(), contextDraft.KnownGaps.ToList(), contextDraft.Integrations.ToList(), contextDraft.Concepts.ToList());
                    parsedScreenshots = contextDraft.Screenshots.ToList();
                    mdFiles = new Dictionary<string, string>(contextDraft.MarkdownFiles, StringComparer.Ordinal);
                    if (string.IsNullOrWhiteSpace(request.Summary)) sysSummary = contextDraft.Summary;
                }
                var sha = ComputeContentHash(request.SystemId, version, sysSummary, mdFiles);

                preparedVersion = new KnowledgeSystemVersion(
                    request.SystemId.Trim(),
                    name,
                    version,
                    owner,
                    domain,
                    sysSummary,
                    request.Tags ?? [],
                    null,
                    now,
                    30,
                    string.IsNullOrWhiteSpace(request.SharePointUrl) ? null : request.SharePointUrl.Trim(),
                    sha,
                    parsedScreenshots,
                    parsedCaps.Capabilities,
                    parsedCaps.KnownGaps,
                    parsedCaps.Integrations,
                    parsedCaps.Concepts,
                    mdFiles,
                    new Dictionary<string, byte[]>(StringComparer.Ordinal));

                resourceType = request.Kind == "system-register" ? "knowledge.system" : "knowledge.version";
                resourceId = $"{preparedVersion.SystemId}@{preparedVersion.Version}";
                action = request.Kind == "system-register" ? "create" : "publish";
                title = request.Title ?? $"Publish {preparedVersion.Name} v{preparedVersion.Version}";
                summary = sysSummary;
                previewMd = $"## {title}\n\n- **System:** `{preparedVersion.SystemId}`\n- **Owner:** {preparedVersion.Owner}\n- **Version:** `{preparedVersion.Version}`\n- **Capabilities:** {preparedVersion.Capabilities.Count}\n- **Known gaps:** {preparedVersion.KnownGaps.Count}\n- **Estimated tokens:** {estimatedTokens}\n\n{sysSummary}";
                break;
            }

            case "kb-article":
            {
                var articleId = Slugify(request.Title ?? request.SystemId);
                var version = string.IsNullOrWhiteSpace(request.Version) ? "1.0.0" : request.Version.Trim();
                var body = request.BodyMarkdown ?? request.Summary ?? string.Empty;
                var artHash = ComputeSha256($"{articleId}|{version}|{body}");
                preparedArticle = new KnowledgeArticle(
                    articleId,
                    request.Title ?? articleId,
                    request.Domain ?? "Articles",
                    version,
                    request.Owner ?? "Knowledge Base Author",
                    request.Summary ?? "Knowledge Base article draft.",
                    request.TargetSystems ?? [],
                    request.Tags ?? [],
                    body,
                    now,
                    artHash);
                resourceType = "knowledge.article";
                resourceId = $"{articleId}@{version}";
                action = "publish";
                title = $"Publish KB article: {preparedArticle.Title}";
                summary = preparedArticle.Summary;
                previewMd = body;
                break;
            }

            case "intent":
            {
                resourceType = "knowledge.intent";
                resourceId = $"intent-{Slugify(request.Title ?? request.SystemId)}";
                action = "create";
                title = request.Title ?? $"New Intent for {request.SystemId}";
                summary = request.Summary ?? "Intent drafted from Knowledge Base context.";
                previewMd = request.BodyMarkdown ?? summary;
                break;
            }

            default:
                return (null, $"Unsupported draft kind '{request.Kind}'. Expected system-register, system-version, kb-article, or intent.");
        }

        var draftHash = ComputeSha256(JsonSerializer.Serialize(new { request.Kind, resourceType, resourceId, previewMd }, JsonOptions));
        var validation = new KnowledgeDraftValidation(true, [], warnings, estimatedTokens);
        var stored = new StoredDraft(
            draftRef,
            draftHash,
            request,
            validation,
            resourceType,
            resourceId,
            action,
            title,
            summary,
            previewMd,
            preparedVersion,
            preparedArticle);
        _drafts[draftRef] = stored;

        return (new KnowledgeDraftResponse(
            draftRef,
            draftHash,
            request.Kind,
            resourceType,
            resourceId,
            action,
            title,
            summary,
            previewMd,
            validation), null);
    }

    public (bool Applied, string? Error) ApplyApprovedEffect(GateEffectCallbackPayload payload)
    {
        if (!_drafts.TryGetValue(payload.DraftRef, out var draft))
            return (false, $"Draft '{payload.DraftRef}' was not found.");

        if (!string.Equals(draft.DraftHash, payload.DraftHash, StringComparison.Ordinal))
            return (false, "Draft hash mismatch; refusing to execute unapproved content.");

        if (draft.PreparedSystemVersion is not null)
        {
            var ver = draft.PreparedSystemVersion;
            var list = _systems.GetOrAdd(ver.SystemId, _ => []);
            lock (_mutationLock)
            {
                list.RemoveAll(existing => string.Equals(existing.Version, ver.Version, StringComparison.Ordinal));
                list.Add(ver);
            }

            _eventRelay.Publish(new ServerEventEnvelope(
                Type: "knowledge.version.published",
                SourceModule: "knowledge",
                Payload: new
                {
                    systemId = ver.SystemId,
                    name = ver.Name,
                    version = ver.Version,
                    sha256 = ver.Sha256,
                },
                Notification: new ServerEventNotification(
                    Title: $"{ver.Name} v{ver.Version} published",
                    Detail: "A newer Knowledge Base context package is available to download.",
                    Severity: "info",
                    ActionIntent: new ServerNavIntent("module", ModuleId: "knowledge"))));
            return (true, null);
        }

        if (draft.PreparedArticle is not null)
        {
            _articles[draft.PreparedArticle.ArticleId] = draft.PreparedArticle;
            return (true, null);
        }

        if (draft.Request.Kind == "intent")
        {
            _intents[draft.ResourceId] = (
                draft.Title,
                draft.PreviewMarkdown,
                draft.Request.TargetSystems ?? [draft.Request.SystemId],
                payload.ApprovedAt);
            return (true, null);
        }

        return (false, "Draft had no executable effect.");
    }

    private List<KnowledgeSystemVersion> GetLatestSystemVersions()
    {
        var list = new List<KnowledgeSystemVersion>();
        foreach (var kv in _systems.OrderBy(k => k.Key, StringComparer.Ordinal))
        {
            lock (_mutationLock)
            {
                if (kv.Value.Count == 0) continue;
                var latest = kv.Value.OrderBy(v => v.Version, Comparer<string>.Create(CompareSemVer)).Last();
                list.Add(latest);
            }
        }
        return list;
    }

    /// <summary>
    /// Loads cached Knowledge Base sources from <c>&lt;dataDir&gt;/context/</c>: supports direct per-source subfolders
    /// (<c>&lt;context&gt;/&lt;source-id&gt;/</c> or <c>&lt;context&gt;/&lt;source-id&gt;/&lt;version&gt;/</c>) as well
    /// as legacy <c>systems/</c> caches. Git clone subfolders (<c>.git/</c>) are loaded by <see cref="LoadRuntimeRegistry"/>.
    /// </summary>
    private void LoadCachedSources(string cacheRoot)
    {
        LoadFixtures(cacheRoot);

        foreach (var sourceDir in Directory.EnumerateDirectories(cacheRoot).Order(StringComparer.Ordinal))
        {
            var name = Path.GetFileName(sourceDir);
            if (name is "systems" or "articles" or "repositories" || Directory.Exists(Path.Combine(sourceDir, ".git")))
            {
                continue;
            }

            if (LoadSystemVersionFromFolder(sourceDir) is { } direct)
            {
                AddLoaded(direct);
                continue;
            }

            foreach (var versionDir in Directory.EnumerateDirectories(sourceDir).Order(StringComparer.Ordinal))
            {
                AddLoaded(LoadSystemVersionFromFolder(versionDir));
            }
        }
    }

    private void LoadFixtures(string fixturesRoot)
    {
        var systemsRoot = Path.Combine(fixturesRoot, "systems");
        if (Directory.Exists(systemsRoot))
        {
            foreach (var systemDir in Directory.EnumerateDirectories(systemsRoot))
            {
                // A repository's context folder sits at systems/<id>/ itself, with no version folder.
                if (ContextFolderReader.IsContextFolder(systemDir))
                {
                    AddLoaded(LoadSystemVersionFromFolder(systemDir));
                    continue;
                }

                foreach (var versionDir in Directory.EnumerateDirectories(systemDir))
                {
                    var loaded = LoadSystemVersionFromFolder(versionDir);
                    if (loaded is null) continue;
                    var list = _systems.GetOrAdd(loaded.SystemId, _ => []);
                    lock (_mutationLock)
                    {
                        list.Add(loaded);
                    }
                }
            }
        }

        var articlesRoot = Path.Combine(fixturesRoot, "articles");
        if (Directory.Exists(articlesRoot))
        {
            foreach (var file in Directory.EnumerateFiles(articlesRoot, "*.json"))
            {
                try
                {
                    var raw = File.ReadAllText(file);
                    using var doc = JsonDocument.Parse(raw);
                    var r = doc.RootElement;
                    var articleId = r.GetProperty("articleId").GetString() ?? Path.GetFileNameWithoutExtension(file);
                    var article = new KnowledgeArticle(
                        articleId,
                        r.GetProperty("title").GetString() ?? articleId,
                        r.GetProperty("category").GetString() ?? "Articles",
                        r.GetProperty("version").GetString() ?? "1.0.0",
                        r.GetProperty("owner").GetString() ?? "Owner",
                        r.GetProperty("summary").GetString() ?? string.Empty,
                        ReadStringArray(r, "relatedSystems"),
                        ReadStringArray(r, "tags"),
                        r.GetProperty("bodyMarkdown").GetString() ?? string.Empty,
                        r.GetProperty("updatedAt").GetString() ?? DateTimeOffset.UtcNow.ToString("O"),
                        ComputeSha256(raw));
                    _articles[articleId] = article;
                }
                catch
                {
                    // Skip malformed sample article rather than failing startup.
                }
            }
        }

        // Seed one sample multi-system workspace when sample fixtures are present.
        if (_systems.ContainsKey("acme-billing") && _systems.ContainsKey("acme-claims"))
        {
            _workspaces["ws-sample-billing-claims"] = new KnowledgeWorkspace(
                "ws-sample-billing-claims",
                "Billing & Claims (Sample Workspace)",
                "Combined multi-system bundle for invoice disputes, partial refunds, and claim verification.",
                ["acme-billing", "acme-claims"],
                _articles.ContainsKey("intent-writing-guide") ? ["intent-writing-guide"] : [],
                "https://example.sharepoint.com/sites/sample-kb/Shared%20Documents/billing-and-claims",
                0,
                "2026-11-28T14:30:00Z");

            // Seed an older v1.0.0 download receipt for the anonymous preview user so update detection is immediately visible in demos.
            RecordUserDownload("anonymous", "acme-billing", "1.0.0");
            RecordUserDownload("anonymous", "acme-claims", "1.0.0");
        }
    }

    /// <summary>Loads every repository context folder, <c>&lt;system&gt;/context/&lt;repository&gt;/</c>, of an <c>intent</c> folder.</summary>
    private void LoadContextFolders(string intentRoot)
    {
        foreach (var systemDir in Directory.EnumerateDirectories(intentRoot).Order(StringComparer.Ordinal))
        {
            var contextDir = Path.Combine(systemDir, "context");
            if (!Directory.Exists(contextDir)) continue;
            foreach (var repoDir in Directory.EnumerateDirectories(contextDir).Order(StringComparer.Ordinal))
            {
                if (ContextFolderReader.IsContextFolder(repoDir)) AddLoaded(LoadSystemVersionFromFolder(repoDir));
            }
        }
    }

    private void AddLoaded(KnowledgeSystemVersion? loaded)
    {
        if (loaded is null) return;
        var list = _systems.GetOrAdd(loaded.SystemId, _ => []);
        lock (_mutationLock)
        {
            if (!list.Any(v => v.Version == loaded.Version)) list.Add(loaded);
        }
    }

    /// <summary>Reads a repository's context folder as it is, into a system version.</summary>
    private static KnowledgeSystemVersion? LoadSystemVersionFromContextFolder(string dir)
    {
        var context = ContextFolderReader.Read(dir, out _);
        if (context is null) return null;
        return new KnowledgeSystemVersion(
            context.SystemId,
            context.Name,
            context.Version,
            context.Owner,
            context.Domain,
            context.Summary,
            context.Tags,
            context.SourceCommit,
            context.GeneratedAt,
            context.FreshnessSlaDays,
            null,
            ComputeDirectoryHash(dir),
            context.Screenshots,
            context.Capabilities,
            context.KnownGaps,
            context.Integrations,
            context.Concepts,
            new Dictionary<string, string>(context.MarkdownFiles, StringComparer.Ordinal),
            ReadScreenshotAssets(dir),
            context.Distribution);
    }

    private static Dictionary<string, byte[]> ReadScreenshotAssets(string dir)
    {
        var binaryAssets = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        var shotsDir = Path.Combine(dir, "screenshots");
        if (Directory.Exists(shotsDir))
        {
            foreach (var file in Directory.EnumerateFiles(shotsDir))
            {
                binaryAssets[$"screenshots/{Path.GetFileName(file)}"] = File.ReadAllBytes(file);
            }
        }
        return binaryAssets;
    }

    private static KnowledgeSystemVersion? LoadSystemVersionFromFolder(string versionDir)
    {
        if (ContextFolderReader.IsContextFolder(versionDir)) return LoadSystemVersionFromContextFolder(versionDir);

        var manifestPath = Path.Combine(versionDir, "manifest.json");
        var capsPath = Path.Combine(versionDir, "capabilities.json");
        if (!File.Exists(manifestPath) || !File.Exists(capsPath)) return null;

        using var mDoc = JsonDocument.Parse(File.ReadAllText(manifestPath));
        var m = mDoc.RootElement;
        var systemId = m.GetProperty("systemId").GetString()!;
        var version = m.GetProperty("version").GetString()!;

        var screenshots = ParseScreenshots(m);
        var parsedCaps = TryParseCapabilitiesJson(File.ReadAllText(capsPath));

        var mdFiles = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var file in Directory.EnumerateFiles(versionDir, "*.md"))
        {
            mdFiles[Path.GetFileName(file)] = File.ReadAllText(file);
        }

        var binaryAssets = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        var shotsDir = Path.Combine(versionDir, "screenshots");
        if (Directory.Exists(shotsDir))
        {
            foreach (var file in Directory.EnumerateFiles(shotsDir))
            {
                binaryAssets[$"screenshots/{Path.GetFileName(file)}"] = File.ReadAllBytes(file);
            }
        }

        var sharePointUrl = m.TryGetProperty("sharePointUrl", out var sp) ? sp.GetString() : null;
        var distribution = ParseDistribution(m, sharePointUrl);
        var summary = m.GetProperty("summary").GetString() ?? string.Empty;
        var sha = ComputeDirectoryHash(versionDir);

        return new KnowledgeSystemVersion(
            systemId,
            m.GetProperty("name").GetString() ?? systemId,
            version,
            m.GetProperty("owner").GetString() ?? "Unknown",
            m.TryGetProperty("domain", out var dom) ? dom.GetString() ?? "General" : "General",
            summary,
            ReadStringArray(m, "tags"),
            m.TryGetProperty("sourceCommit", out var sc) ? sc.GetString() : null,
            m.GetProperty("generatedAt").GetString() ?? DateTimeOffset.UtcNow.ToString("O"),
            m.TryGetProperty("freshnessSlaDays", out var sla) ? sla.GetInt32() : 30,
            sharePointUrl,
            sha,
            screenshots,
            parsedCaps.Capabilities,
            parsedCaps.KnownGaps,
            parsedCaps.Integrations,
            parsedCaps.Concepts,
            mdFiles,
            binaryAssets,
            distribution);
    }

    private KnowledgeDistributionConfig? EffectiveDistribution(KnowledgeSystemVersion version)
    {
        if (_distributionOverrides.TryGetValue(version.SystemId, out var custom)) return custom;
        if (version.Distribution is not null) return version.Distribution;
        if (!string.IsNullOrWhiteSpace(version.SharePointUrl))
        {
            return new KnowledgeDistributionConfig("sharepoint-link", version.SharePointUrl, BrowseUrl: version.SharePointUrl);
        }
        return null;
    }

    private static KnowledgeDistributionConfig? ParseDistribution(JsonElement manifestRoot, string? fallbackSharePointUrl)
    {
        if (manifestRoot.TryGetProperty("distribution", out var d) && d.ValueKind == JsonValueKind.Object)
        {
            var type = d.TryGetProperty("type", out var tp) ? tp.GetString() : null;
            var baseLoc = d.TryGetProperty("baseLocation", out var bp) ? bp.GetString() : null;
            if (!string.IsNullOrWhiteSpace(type) && !string.IsNullOrWhiteSpace(baseLoc))
            {
                return new KnowledgeDistributionConfig(
                    Type: type,
                    BaseLocation: baseLoc,
                    AssetName: d.TryGetProperty("assetName", out var ap) ? ap.GetString() : null,
                    PointerAsset: d.TryGetProperty("pointerAsset", out var pp) ? pp.GetString() : null,
                    PageId: d.TryGetProperty("pageId", out var pid) ? pid.GetString() : null,
                    Channel: d.TryGetProperty("channel", out var ch) ? ch.GetString() : null,
                    BrowseUrl: d.TryGetProperty("browseUrl", out var bu) ? bu.GetString() : null,
                    AuthProfileRef: d.TryGetProperty("authProfileRef", out var ar) ? ar.GetString() : null);
            }
        }

        if (!string.IsNullOrWhiteSpace(fallbackSharePointUrl))
        {
            return new KnowledgeDistributionConfig("sharepoint-link", fallbackSharePointUrl, BrowseUrl: fallbackSharePointUrl);
        }

        return null;
    }

    private sealed record PersistedRuntimeRegistry(
        List<KnowledgeRegisterSourceRequest> Sources,
        Dictionary<string, KnowledgeDistributionConfig> DistributionOverrides);

    private void LoadRuntimeRegistry(string registryPath)
    {
        try
        {
            var parsed = JsonSerializer.Deserialize<PersistedRuntimeRegistry>(File.ReadAllText(registryPath), JsonOptions);
            if (parsed is null) return;
            foreach (var src in parsed.Sources ?? [])
            {
                RegisterRuntimeSource(src);
            }
            foreach (var kv in parsed.DistributionOverrides ?? [])
            {
                _distributionOverrides[kv.Key] = kv.Value;
            }
        }
        catch
        {
            // Ignore corrupted runtime registry rather than failing startup.
        }
    }

    private void PersistRuntimeRegistry()
    {
        if (string.IsNullOrWhiteSpace(_registryPath)) return;
        try
        {
            var dir = Path.GetDirectoryName(_registryPath);
            if (!string.IsNullOrWhiteSpace(dir)) Directory.CreateDirectory(dir);

            var sources = new List<KnowledgeRegisterSourceRequest>();
            foreach (var kv in _distributionOverrides.OrderBy(k => k.Key, StringComparer.Ordinal))
            {
                if (_systems.TryGetValue(kv.Key, out var list) && list.Count > 0)
                {
                    KnowledgeSystemVersion latest;
                    lock (_mutationLock) { latest = list.OrderBy(v => v.Version, Comparer<string>.Create(CompareSemVer)).Last(); }
                    sources.Add(new KnowledgeRegisterSourceRequest(
                        latest.SystemId, latest.Name, latest.Owner, latest.Domain, latest.Summary,
                        kv.Value, latest.Version, latest.Tags));
                }
            }

            var payload = new PersistedRuntimeRegistry(
                sources,
                new Dictionary<string, KnowledgeDistributionConfig>(_distributionOverrides, StringComparer.Ordinal));
            File.WriteAllText(_registryPath, JsonSerializer.Serialize(payload, JsonOptions));
        }
        catch
        {
            // Best-effort persistence on read-only environments.
        }
    }

    private static void ExtractZipSafely(byte[] zipBytes, string targetDir)
    {
        Directory.CreateDirectory(targetDir);
        var fullRoot = Path.GetFullPath(targetDir);
        using var ms = new MemoryStream(zipBytes);
        using var archive = new ZipArchive(ms, ZipArchiveMode.Read);
        foreach (var entry in archive.Entries)
        {
            if (string.IsNullOrEmpty(entry.Name) || entry.FullName.EndsWith('/')) continue;
            var destination = Path.GetFullPath(Path.Combine(fullRoot, entry.FullName));
            if (!destination.StartsWith(fullRoot + Path.DirectorySeparatorChar, StringComparison.Ordinal))
            {
                throw new InvalidOperationException($"Refusing unsafe ZIP entry path: {entry.FullName}");
            }
            var parent = Path.GetDirectoryName(destination);
            if (!string.IsNullOrWhiteSpace(parent)) Directory.CreateDirectory(parent);
            entry.ExtractToFile(destination, overwrite: true);
        }
    }

    private static string? LocateKitDirectory(string extractRoot, string systemId)
    {
        var direct = new[]
        {
            Path.Combine(extractRoot, "systems", systemId),
            extractRoot,
        };
        foreach (var dir in direct)
        {
            if (File.Exists(Path.Combine(dir, "manifest.json")) && File.Exists(Path.Combine(dir, "capabilities.json")))
                return dir;
            if (ContextFolderReader.IsContextFolder(dir))
                return dir;
        }

        // A package that holds a repository's context folder as it is.
        foreach (var overview in Directory.EnumerateFiles(extractRoot, "overview.md", SearchOption.AllDirectories))
        {
            var dir = Path.GetDirectoryName(overview);
            if (dir is not null && ContextFolderReader.IsContextFolder(dir) && File.Exists(Path.Combine(dir, "rules.md")))
                return dir;
        }

        foreach (var manifestFile in Directory.EnumerateFiles(extractRoot, "manifest.json", SearchOption.AllDirectories))
        {
            var dir = Path.GetDirectoryName(manifestFile);
            if (dir is not null && File.Exists(Path.Combine(dir, "capabilities.json")))
                return dir;
        }
        return null;
    }

    private static void CopyDirectoryOverwrite(string sourceDir, string targetDir)
    {
        Directory.CreateDirectory(targetDir);
        foreach (var file in Directory.GetFiles(sourceDir, "*", SearchOption.AllDirectories))
        {
            var rel = Path.GetRelativePath(sourceDir, file);
            var dest = Path.Combine(targetDir, rel);
            var parent = Path.GetDirectoryName(dest);
            if (!string.IsNullOrWhiteSpace(parent)) Directory.CreateDirectory(parent);
            File.Copy(file, dest, overwrite: true);
        }
    }

    private static KnowledgeLandscape SynthesizeLandscape(IReadOnlyList<KnowledgeSystemVersion> systems)
    {
        var namesById = systems.ToDictionary(s => s.SystemId, s => s.Name, StringComparer.Ordinal);
        var edges = new List<KnowledgeLandscapeEdge>();
        var seenEdges = new HashSet<string>(StringComparer.Ordinal);

        foreach (var sys in systems)
        {
            foreach (var integration in sys.Integrations)
            {
                var key = $"{sys.SystemId}->{integration.TargetSystemId}:{integration.Direction}:{integration.Mechanism}";
                if (!seenEdges.Add(key)) continue;
                edges.Add(new KnowledgeLandscapeEdge(
                    sys.SystemId,
                    sys.Name,
                    integration.TargetSystemId,
                    namesById.GetValueOrDefault(integration.TargetSystemId, integration.TargetSystemId),
                    integration.Direction,
                    integration.Mechanism,
                    integration.SharedIdentifiers,
                    integration.Summary));
            }
        }

        var mermaid = new StringBuilder();
        mermaid.AppendLine("flowchart LR");
        foreach (var sys in systems)
        {
            var nodeId = sys.SystemId.Replace('-', '_');
            mermaid.AppendLine($"    {nodeId}[\"{sys.Name} (v{sys.Version})\"]");
        }
        foreach (var edge in edges)
        {
            var fromNode = edge.FromSystemId.Replace('-', '_');
            var toNode = edge.ToSystemId.Replace('-', '_');
            var arrow = edge.Direction switch
            {
                "bidirectional" => "<-->",
                "inbound" => "<--",
                _ => "-->",
            };
            var idSuffix = edge.SharedIdentifiers.Count > 0 ? $" ({string.Join(", ", edge.SharedIdentifiers)})" : string.Empty;
            mermaid.AppendLine($"    {fromNode} {arrow}|\"{edge.Mechanism}{idSuffix}\"| {toNode}");
        }

        var landscapeMd = new StringBuilder();
        landscapeMd.AppendLine("# Cross-System Landscape (Auto-Synthesized)");
        landscapeMd.AppendLine();
        landscapeMd.AppendLine($"Synthesized automatically from {systems.Count} system context package(s).");
        landscapeMd.AppendLine();
        landscapeMd.AppendLine("```mermaid");
        landscapeMd.Append(mermaid);
        landscapeMd.AppendLine("```");
        landscapeMd.AppendLine();
        landscapeMd.AppendLine("## Integrations");
        landscapeMd.AppendLine();
        foreach (var edge in edges)
        {
            var shared = edge.SharedIdentifiers.Count > 0 ? $" Shared identifiers: {string.Join(", ", edge.SharedIdentifiers)}." : string.Empty;
            landscapeMd.AppendLine($"- **{edge.FromSystemName}** ({edge.Direction}) **{edge.ToSystemName}** via {edge.Mechanism}: {edge.Summary}{shared}");
        }

        var conceptBuckets = new Dictionary<string, (string Name, string? Identifier, List<string> Ids, List<string> Names, List<string> Defs)>(StringComparer.OrdinalIgnoreCase);
        foreach (var sys in systems)
        {
            foreach (var c in sys.Concepts)
            {
                if (!conceptBuckets.TryGetValue(c.Name, out var bucket))
                {
                    bucket = (c.Name, c.Identifier, [], [], []);
                    conceptBuckets[c.Name] = bucket;
                }
                if (string.IsNullOrWhiteSpace(bucket.Identifier) && !string.IsNullOrWhiteSpace(c.Identifier))
                {
                    bucket = bucket with { Identifier = c.Identifier };
                    conceptBuckets[c.Name] = bucket;
                }
                bucket.Ids.Add(sys.SystemId);
                bucket.Names.Add(sys.Name);
                bucket.Defs.Add($"{sys.Name}: {c.Definition}");
            }
        }

        var sharedConcepts = conceptBuckets.Values
            .OrderByDescending(b => b.Ids.Count)
            .ThenBy(b => b.Name, StringComparer.OrdinalIgnoreCase)
            .Select(b => new KnowledgeSharedConcept(b.Name, b.Identifier, b.Ids, b.Names, b.Defs))
            .ToList();

        var sharedMd = new StringBuilder();
        sharedMd.AppendLine("# Shared Concepts & Identifiers (Auto-Synthesized)");
        sharedMd.AppendLine();
        sharedMd.AppendLine("| Concept | Identifier | Systems | Definitions |");
        sharedMd.AppendLine("| --- | --- | --- | --- |");
        foreach (var sc in sharedConcepts)
        {
            var idCell = string.IsNullOrWhiteSpace(sc.Identifier) ? "—" : $"`{sc.Identifier}`";
            sharedMd.AppendLine($"| {sc.Name} | {idCell} | {string.Join(", ", sc.SystemNames)} | {string.Join(" / ", sc.Definitions)} |");
        }

        return new KnowledgeLandscape(
            mermaid.ToString().TrimEnd(),
            landscapeMd.ToString(),
            sharedMd.ToString(),
            edges,
            sharedConcepts);
    }

    private static string BuildOfflineViewerHtml(
        string workspaceName,
        string generatedAt,
        IReadOnlyList<KnowledgeSystemVersion> systems,
        KnowledgeLandscape? landscape,
        IReadOnlyList<KnowledgeArticle> articles)
    {
        var sb = new StringBuilder();
        sb.AppendLine("<!doctype html>");
        sb.AppendLine("<html lang=\"en\"><head><meta charset=\"utf-8\" /><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />");
        sb.AppendLine($"<title>{WebUtility.HtmlEncode(workspaceName)} — Offline Knowledge Base Viewer</title>");
        sb.AppendLine("<style>:root{color-scheme:light dark;font-family:system-ui,-apple-system,sans-serif}body{max-width:980px;margin:0 auto;padding:24px;line-height:1.5;background:Canvas;color:CanvasText}.card{border:1px solid GrayText;border-radius:10px;padding:18px;margin-bottom:18px}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.badge{border:1px solid GrayText;border-radius:999px;padding:2px 10px;font-size:.8rem}.muted{opacity:.78;font-size:.92rem}.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}.shot{margin:0;border:1px solid GrayText;border-radius:8px;padding:10px}.shot img{width:100%;height:auto}code{font-family:ui-monospace,monospace}pre{overflow-x:auto;padding:12px;border:1px solid GrayText;border-radius:8px}</style>");
        sb.AppendLine("</head><body>");
        sb.AppendLine($"<header class=\"card\"><h1>{WebUtility.HtmlEncode(workspaceName)}</h1><p class=\"muted\">Generated {WebUtility.HtmlEncode(generatedAt)} · {systems.Count} system(s)</p><p>Open this folder in Claude Desktop or Claude Code to enquire what is possible, what is missing, or draft an intent.</p></header>");

        foreach (var sys in systems)
        {
            sb.AppendLine($"<section class=\"card\"><div class=\"row\"><h2>{WebUtility.HtmlEncode(sys.Name)}</h2><span class=\"badge\">v{WebUtility.HtmlEncode(sys.Version)}</span></div>");
            sb.AppendLine($"<p class=\"muted\">Owner: {WebUtility.HtmlEncode(sys.Owner)} · Domain: {WebUtility.HtmlEncode(sys.Domain)}</p><p>{WebUtility.HtmlEncode(sys.Summary)}</p>");
            sb.AppendLine("<h3>Capabilities</h3><ul>");
            foreach (var c in sys.Capabilities)
            {
                sb.AppendLine($"<li><strong>{WebUtility.HtmlEncode(c.Name)}</strong> <code>{WebUtility.HtmlEncode(c.Id)}</code> <span class=\"badge\">{WebUtility.HtmlEncode(c.Status)}</span><p>{WebUtility.HtmlEncode(c.Summary)}</p></li>");
            }
            sb.AppendLine("</ul><h3>Known Gaps</h3><ul>");
            foreach (var g in sys.KnownGaps)
            {
                sb.AppendLine($"<li><strong>{WebUtility.HtmlEncode(g.Name)}</strong> <code>{WebUtility.HtmlEncode(g.Id)}</code><p>{WebUtility.HtmlEncode(g.Summary)}</p></li>");
            }
            sb.AppendLine("</ul>");
            if (sys.Screenshots.Count > 0)
            {
                sb.AppendLine("<h3>Screenshots</h3><div class=\"shots\">");
                foreach (var shot in sys.Screenshots)
                {
                    sb.AppendLine($"<figure class=\"shot\"><img src=\"systems/{WebUtility.HtmlEncode(sys.SystemId)}/{WebUtility.HtmlEncode(shot.File)}\" alt=\"{WebUtility.HtmlEncode(shot.Title)}\" /><figcaption><strong>{WebUtility.HtmlEncode(shot.Title)}</strong> — {WebUtility.HtmlEncode(shot.Caption)}</figcaption></figure>");
                }
                sb.AppendLine("</div>");
            }
            sb.AppendLine("</section>");
        }

        if (landscape is not null)
        {
            sb.AppendLine($"<section class=\"card\"><h2>Cross-System Landscape</h2><pre>{WebUtility.HtmlEncode(landscape.LandscapeMarkdown)}</pre></section>");
        }

        if (articles.Count > 0)
        {
            sb.AppendLine("<section class=\"card\"><h2>Knowledge Base Articles</h2><ul>");
            foreach (var a in articles)
            {
                sb.AppendLine($"<li><strong>{WebUtility.HtmlEncode(a.Title)}</strong> ({WebUtility.HtmlEncode(a.Category)}) — {WebUtility.HtmlEncode(a.Summary)}</li>");
            }
            sb.AppendLine("</ul></section>");
        }

        sb.AppendLine("</body></html>");
        return sb.ToString();
    }

    private string ReadTemplateFile(string relativePath, string fallback)
    {
        var full = Path.Combine(_templatesRoot, relativePath);
        return File.Exists(full) ? File.ReadAllText(full) : fallback;
    }

    private static string DefaultClaudeMd() =>
        "# Knowledge Base Workspace\n\nRead `workspace-manifest.json` and `systems/` to answer questions grounded in the included system versions.\n";

    private static void WriteTextEntry(ZipArchive zip, string path, string content)
    {
        var entry = zip.CreateEntry(path, CompressionLevel.Optimal);
        using var writer = new StreamWriter(entry.Open(), new UTF8Encoding(false));
        writer.Write(content);
    }

    private static void WriteBinaryEntry(ZipArchive zip, string path, byte[] bytes)
    {
        var entry = zip.CreateEntry(path, CompressionLevel.Optimal);
        using var stream = entry.Open();
        stream.Write(bytes, 0, bytes.Length);
    }

    private static void ScanSecrets(string text, string label, List<string> errors)
    {
        foreach (var (name, regex) in SecretPatterns)
        {
            if (regex.IsMatch(text))
            {
                errors.Add($"{label}: potential secret detected ({name}).");
            }
        }
    }

    private static (List<KnowledgeCapability> Capabilities, List<KnowledgeKnownGap> KnownGaps, List<KnowledgeIntegration> Integrations, List<KnowledgeConcept> Concepts)
        TryParseCapabilitiesJson(string? json)
    {
        var caps = new List<KnowledgeCapability>();
        var gaps = new List<KnowledgeKnownGap>();
        var integrations = new List<KnowledgeIntegration>();
        var concepts = new List<KnowledgeConcept>();
        if (string.IsNullOrWhiteSpace(json)) return (caps, gaps, integrations, concepts);

        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            if (root.TryGetProperty("capabilities", out var cArr) && cArr.ValueKind == JsonValueKind.Array)
            {
                foreach (var c in cArr.EnumerateArray())
                {
                    caps.Add(new KnowledgeCapability(
                        c.GetProperty("id").GetString() ?? string.Empty,
                        c.GetProperty("name").GetString() ?? string.Empty,
                        c.GetProperty("domain").GetString() ?? "General",
                        c.GetProperty("status").GetString() ?? "supported",
                        c.GetProperty("summary").GetString() ?? string.Empty,
                        ReadStringArray(c, "actors"),
                        ReadStringArray(c, "rules"),
                        ReadStringArray(c, "limits"),
                        ReadStringArray(c, "relatedSystems"),
                        ReadStringArray(c, "sharedConcepts"),
                        ReadStringArray(c, "screenshotIds")));
                }
            }
            if (root.TryGetProperty("knownGaps", out var gArr) && gArr.ValueKind == JsonValueKind.Array)
            {
                foreach (var g in gArr.EnumerateArray())
                {
                    gaps.Add(new KnowledgeKnownGap(
                        g.GetProperty("id").GetString() ?? string.Empty,
                        g.GetProperty("name").GetString() ?? string.Empty,
                        g.GetProperty("summary").GetString() ?? string.Empty,
                        g.TryGetProperty("workaround", out var w) ? w.GetString() : null,
                        ReadStringArray(g, "relatedSystems")));
                }
            }
            if (root.TryGetProperty("integrations", out var iArr) && iArr.ValueKind == JsonValueKind.Array)
            {
                foreach (var i in iArr.EnumerateArray())
                {
                    integrations.Add(new KnowledgeIntegration(
                        i.GetProperty("targetSystemId").GetString() ?? string.Empty,
                        i.GetProperty("direction").GetString() ?? "outbound",
                        i.TryGetProperty("mechanism", out var mech) ? mech.GetString() ?? "API" : "API",
                        ReadStringArray(i, "sharedIdentifiers"),
                        i.GetProperty("summary").GetString() ?? string.Empty));
                }
            }
            if (root.TryGetProperty("concepts", out var conArr) && conArr.ValueKind == JsonValueKind.Array)
            {
                foreach (var con in conArr.EnumerateArray())
                {
                    concepts.Add(new KnowledgeConcept(
                        con.GetProperty("name").GetString() ?? string.Empty,
                        con.TryGetProperty("identifier", out var idEl) ? idEl.GetString() : null,
                        con.GetProperty("definition").GetString() ?? string.Empty));
                }
            }
        }
        catch
        {
            // Keep partial lists empty on invalid JSON.
        }

        return (caps, gaps, integrations, concepts);
    }

    private static List<KnowledgeScreenshot> TryParseScreenshotsFromManifest(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            using var doc = JsonDocument.Parse(json);
            return ParseScreenshots(doc.RootElement);
        }
        catch
        {
            return [];
        }
    }

    private static List<KnowledgeScreenshot> ParseScreenshots(JsonElement root)
    {
        var list = new List<KnowledgeScreenshot>();
        if (!root.TryGetProperty("screenshots", out var arr) || arr.ValueKind != JsonValueKind.Array)
            return list;

        foreach (var item in arr.EnumerateArray())
        {
            list.Add(new KnowledgeScreenshot(
                item.GetProperty("id").GetString() ?? string.Empty,
                item.GetProperty("file").GetString() ?? string.Empty,
                item.GetProperty("title").GetString() ?? string.Empty,
                item.TryGetProperty("caption", out var cap) ? cap.GetString() ?? string.Empty : string.Empty,
                ReadStringArray(item, "capabilityIds")));
        }
        return list;
    }

    private static List<string> ReadStringArray(JsonElement parent, string name)
    {
        if (!parent.TryGetProperty(name, out var arr) || arr.ValueKind != JsonValueKind.Array) return [];
        var list = new List<string>();
        foreach (var item in arr.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.String && item.GetString() is { } s) list.Add(s);
        }
        return list;
    }

    private static bool Matches(string query, params string[] fields)
    {
        if (string.IsNullOrWhiteSpace(query)) return true;
        return fields.Any(f => f.Contains(query, StringComparison.OrdinalIgnoreCase));
    }

    private static int CompareSemVer(string a, string b)
    {
        var pa = a.Split('-')[0].Split('.').Select(p => int.TryParse(p, out var n) ? n : 0).ToArray();
        var pb = b.Split('-')[0].Split('.').Select(p => int.TryParse(p, out var n) ? n : 0).ToArray();
        for (var i = 0; i < Math.Max(pa.Length, pb.Length); i++)
        {
            var va = i < pa.Length ? pa[i] : 0;
            var vb = i < pb.Length ? pb[i] : 0;
            if (va != vb) return va.CompareTo(vb);
        }
        return string.CompareOrdinal(a, b);
    }

    /// <summary>Reads draft files that form a repository's context folder (overview.md with front matter, no kit JSON).</summary>
    private static ContextFolderReader.ContextFolder? ReadContextDraft(IReadOnlyDictionary<string, string>? files)
    {
        if (files is null || !files.ContainsKey("overview.md") || files.ContainsKey("manifest.json") || files.ContainsKey("capabilities.json"))
            return null;
        var temp = Path.Combine(Path.GetTempPath(), $"dojo-kb-context-draft-{Guid.NewGuid():N}");
        try
        {
            Directory.CreateDirectory(temp);
            foreach (var (name, text) in files)
            {
                var safe = Path.GetFileName(name);
                if (!safe.EndsWith(".md", StringComparison.OrdinalIgnoreCase) || safe != name) continue;
                File.WriteAllText(Path.Combine(temp, safe), text);
            }
            return ContextFolderReader.Read(temp, out _);
        }
        finally
        {
            Directory.Delete(temp, recursive: true);
        }
    }

    private static string ComputeDirectoryHash(string dir)
    {
        using var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var files = Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories)
            .Select(f => (Full: f, Rel: Path.GetRelativePath(dir, f).Replace('\\', '/')))
            .OrderBy(x => x.Rel, StringComparer.Ordinal);

        foreach (var (full, rel) in files)
        {
            sha.AppendData(Encoding.UTF8.GetBytes(rel + "\0"));
            sha.AppendData(File.ReadAllBytes(full));
            sha.AppendData("\0"u8);
        }
        return Convert.ToHexStringLower(sha.GetHashAndReset());
    }

    private static string ComputeContentHash(string systemId, string version, string summary, Dictionary<string, string> mdFiles)
    {
        using var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        sha.AppendData(Encoding.UTF8.GetBytes($"{systemId}|{version}|{summary}\0"));
        foreach (var kv in mdFiles.OrderBy(k => k.Key, StringComparer.Ordinal))
        {
            sha.AppendData(Encoding.UTF8.GetBytes($"{kv.Key}\0{kv.Value}\0"));
        }
        return Convert.ToHexStringLower(sha.GetHashAndReset());
    }

    private static string ComputeSha256(string text) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    private static string ResolvePath(string contentRoot, string path) =>
        Path.IsPathRooted(path) ? path : Path.GetFullPath(Path.Combine(contentRoot, path));

    private static string Slugify(string value)
    {
        var lower = SlugNonAlphaNumRegex().Replace(value.Trim().ToLowerInvariant(), "-").Trim('-');
        return string.IsNullOrEmpty(lower) ? "knowledge" : lower;
    }

    [GeneratedRegex(@"-----BEGIN [A-Z ]*PRIVATE KEY-----")]
    private static partial Regex PrivateKeyRegex();

    [GeneratedRegex(@"\bAKIA[0-9A-Z]{16}\b")]
    private static partial Regex AwsKeyRegex();

    [GeneratedRegex(@"\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b")]
    private static partial Regex GitHubTokenRegex();

    [GeneratedRegex(@"Authorization:\s*Bearer\s+[A-Za-z0-9._-]{20,}", RegexOptions.IgnoreCase)]
    private static partial Regex BearerTokenRegex();

    [GeneratedRegex(@"(?:Password|Pwd)\s*=\s*[^;\s""']{6,}", RegexOptions.IgnoreCase)]
    private static partial Regex ConnStringPasswordRegex();

    [GeneratedRegex(@"\b(?:api_key|api_secret|client_secret|secret_key)\s*[:=]\s*[""'][A-Za-z0-9_\-]{12,}[""']", RegexOptions.IgnoreCase)]
    private static partial Regex ApiSecretRegex();

    [GeneratedRegex(@"[^a-z0-9]+")]
    private static partial Regex SlugNonAlphaNumRegex();
}
