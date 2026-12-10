using System.Formats.Tar;
using System.IO.Compression;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Dojo.Host.Gate;

namespace Dojo.Host.Catalog;

/// <summary>
/// Where the catalog's upstream lives: a <c>folder</c> on this machine (for example a clone the person keeps up to date)
/// or a <c>github</c> repository read at a ref. <c>Directory</c> is the catalog's folder inside it (empty for the root);
/// <c>TokenEnv</c> names the environment variable holding a token for a private repository, never the token itself.
/// </summary>
public sealed record CatalogUpstreamConfig(
    string Type,
    string? Path,
    string? Repository,
    string? Ref,
    string? Directory,
    string? TokenEnv);

/// <summary>One agent as the upstream holds it: under <c>entries/</c> (listed) or <c>retired/</c>, with its evidence.</summary>
public sealed record CatalogUpstreamFile(
    string Id,
    CatalogEntry Entry,
    bool Retired,
    string Hash,
    string? Uri,
    IReadOnlyList<GateEvidence> Evidence);

/// <summary>The upstream as read at one revision, and the files it could not use, with why.</summary>
public sealed record CatalogUpstreamSnapshot(
    string Source,
    string Revision,
    IReadOnlyList<CatalogUpstreamFile> Files,
    IReadOnlyList<string> Problems);

/// <summary>Reads a catalog upstream. Tests give it a fake HTTP handler; the folder kind needs no network.</summary>
public sealed partial class CatalogUpstreamReader(IHttpClientFactory httpClientFactory)
{
    public const string HttpClientName = "CatalogUpstream";
    public const string TypeFolder = "folder";
    public const string TypeGitHub = "github";

    private const int MaxFileBytes = 256 * 1024;
    private const long MaxArchiveBytes = 32L * 1024 * 1024;

    [GeneratedRegex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")]
    private static partial Regex RepositoryPattern();

    [GeneratedRegex("^[A-Za-z0-9_./-]+$")]
    private static partial Regex RefPattern();

    [GeneratedRegex("^[A-Z_][A-Z0-9_]*$")]
    private static partial Regex EnvPattern();

    /// <summary>Checks a configuration before it is saved; null when it is usable.</summary>
    public static string? Validate(CatalogUpstreamConfig? config)
    {
        if (config is null)
        {
            return "An upstream configuration is required.";
        }

        if (config.Directory is { Length: > 0 } dir && (dir.Contains("..", StringComparison.Ordinal) || dir.StartsWith('/') || dir.Contains('\\')))
        {
            return "directory is a relative path inside the upstream, without '..'.";
        }

        if (config.TokenEnv is { Length: > 0 } env && !EnvPattern().IsMatch(env))
        {
            return "tokenEnv names an environment variable, such as CATALOG_TOKEN.";
        }

        return config.Type switch
        {
            TypeFolder when string.IsNullOrWhiteSpace(config.Path) => "A folder upstream needs a path.",
            TypeFolder => null,
            TypeGitHub when string.IsNullOrWhiteSpace(config.Repository) || !RepositoryPattern().IsMatch(config.Repository) =>
                "A github upstream needs repository as owner/name.",
            TypeGitHub when config.Ref is { Length: > 0 } r && (!RefPattern().IsMatch(r) || r.Contains("..", StringComparison.Ordinal)) =>
                "ref is a branch, tag or commit name.",
            TypeGitHub => null,
            _ => "type must be 'folder' or 'github'.",
        };
    }

    public static string Describe(CatalogUpstreamConfig config) => config.Type == TypeGitHub
        ? $"github:{config.Repository}@{RefOf(config)}{DirectorySuffix(config)}"
        : $"folder:{config.Path}{DirectorySuffix(config)}";

    public Task<CatalogUpstreamSnapshot> ReadAsync(CatalogUpstreamConfig config, CancellationToken cancellationToken) =>
        config.Type == TypeGitHub ? ReadGitHubAsync(config, cancellationToken) : Task.FromResult(ReadFolder(config));

    private static CatalogUpstreamSnapshot ReadFolder(CatalogUpstreamConfig config)
    {
        var root = System.IO.Path.GetFullPath(System.IO.Path.Combine(config.Path!, Normalize(config.Directory)));
        if (!System.IO.Directory.Exists(root))
        {
            throw new CatalogUpstreamException($"The upstream folder '{root}' does not exist.");
        }

        var files = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        // Legacy flat folders: entries/<id>.json, retired/<id>.json, evidence/<id>.json
        foreach (var folder in new[] { "entries", "retired", "evidence" })
        {
            var dir = System.IO.Path.Combine(root, folder);
            if (!System.IO.Directory.Exists(dir))
            {
                continue;
            }

            foreach (var path in System.IO.Directory.EnumerateFiles(dir, "*.json"))
            {
                if (new FileInfo(path).Length <= MaxFileBytes)
                {
                    files[$"{folder}/{System.IO.Path.GetFileName(path)}"] = File.ReadAllBytes(path);
                }
            }
        }

        // Subfolder layout: <id>/agent.json (plus optional <id>/evidence.json) and retired/<id>/agent.json
        foreach (var dir in System.IO.Directory.EnumerateDirectories(root))
        {
            var name = System.IO.Path.GetFileName(dir);
            if (name is "entries" or "evidence")
            {
                continue;
            }

            if (name == CatalogFolder.RetiredFolder)
            {
                foreach (var retiredAgentDir in System.IO.Directory.EnumerateDirectories(dir))
                {
                    var retiredId = System.IO.Path.GetFileName(retiredAgentDir);
                    var retiredManifest = System.IO.Path.Combine(retiredAgentDir, CatalogFolder.AgentFileName);
                    if (File.Exists(retiredManifest) && new FileInfo(retiredManifest).Length <= MaxFileBytes)
                    {
                        files[$"{CatalogFolder.RetiredFolder}/{retiredId}/{CatalogFolder.AgentFileName}"] = File.ReadAllBytes(retiredManifest);
                    }
                }

                continue;
            }

            var manifest = System.IO.Path.Combine(dir, CatalogFolder.AgentFileName);
            if (File.Exists(manifest) && new FileInfo(manifest).Length <= MaxFileBytes)
            {
                files[$"{name}/{CatalogFolder.AgentFileName}"] = File.ReadAllBytes(manifest);
            }

            var evidenceFile = System.IO.Path.Combine(dir, "evidence.json");
            if (File.Exists(evidenceFile) && new FileInfo(evidenceFile).Length <= MaxFileBytes)
            {
                files[$"{name}/evidence.json"] = File.ReadAllBytes(evidenceFile);
            }
        }

        var revision = "content:" + ContentHash(files)[..16];
        return Build(Describe(config), revision, files, _ => null);
    }

    private async Task<CatalogUpstreamSnapshot> ReadGitHubAsync(CatalogUpstreamConfig config, CancellationToken cancellationToken)
    {
        var client = httpClientFactory.CreateClient(HttpClientName);
        var repository = config.Repository!;
        var token = string.IsNullOrWhiteSpace(config.TokenEnv) ? null : Environment.GetEnvironmentVariable(config.TokenEnv);

        using var shaRequest = GitHubRequest($"https://api.github.com/repos/{repository}/commits/{Uri.EscapeDataString(RefOf(config))}", "application/vnd.github.sha", token);
        using var shaResponse = await client.SendAsync(shaRequest, cancellationToken);
        if (!shaResponse.IsSuccessStatusCode)
        {
            throw new CatalogUpstreamException($"GitHub did not resolve {repository}@{RefOf(config)} (HTTP {(int)shaResponse.StatusCode}).");
        }

        var sha = (await shaResponse.Content.ReadAsStringAsync(cancellationToken)).Trim();
        if (sha.Length is < 7 or > 64 || !sha.All(Uri.IsHexDigit))
        {
            throw new CatalogUpstreamException($"GitHub answered {repository}@{RefOf(config)} with something that is not a commit.");
        }

        using var tarRequest = GitHubRequest($"https://api.github.com/repos/{repository}/tarball/{sha}", "application/vnd.github+json", token);
        using var tarResponse = await client.SendAsync(tarRequest, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        if (!tarResponse.IsSuccessStatusCode)
        {
            throw new CatalogUpstreamException($"GitHub did not send the archive of {repository}@{sha[..7]} (HTTP {(int)tarResponse.StatusCode}).");
        }

        if (tarResponse.Content.Headers.ContentLength > MaxArchiveBytes)
        {
            throw new CatalogUpstreamException($"The archive of {repository} is larger than {MaxArchiveBytes / (1024 * 1024)} MB.");
        }

        var prefix = Normalize(config.Directory);
        var files = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        await using (var stream = await tarResponse.Content.ReadAsStreamAsync(cancellationToken))
        await using (var gzip = new GZipStream(stream, CompressionMode.Decompress))
        {
            using var reader = new TarReader(gzip);
            long total = 0;
            while (await reader.GetNextEntryAsync(copyData: false, cancellationToken) is { } entry)
            {
                if (entry.EntryType is not (TarEntryType.RegularFile or TarEntryType.V7RegularFile) || entry.DataStream is null)
                {
                    continue;
                }

                total += entry.Length;
                if (total > MaxArchiveBytes)
                {
                    throw new CatalogUpstreamException($"The archive of {repository} is larger than {MaxArchiveBytes / (1024 * 1024)} MB.");
                }

                // GitHub names every path "<owner>-<repo>-<sha>/...": drop that first segment.
                var slash = entry.Name.IndexOf('/', StringComparison.Ordinal);
                var path = slash < 0 ? entry.Name : entry.Name[(slash + 1)..];
                if (prefix.Length > 0)
                {
                    if (!path.StartsWith(prefix + "/", StringComparison.Ordinal))
                    {
                        continue;
                    }

                    path = path[(prefix.Length + 1)..];
                }

                if (!IsCatalogFile(path) || entry.Length > MaxFileBytes)
                {
                    continue;
                }

                using var buffer = new MemoryStream();
                await entry.DataStream.CopyToAsync(buffer, cancellationToken);
                files[path] = buffer.ToArray();
            }
        }

        var blobBase = $"https://github.com/{repository}/blob/{sha}/{(prefix.Length > 0 ? prefix + "/" : string.Empty)}";
        return Build(Describe(config), sha, files, path => blobBase + path);
    }

    private static CatalogUpstreamSnapshot Build(
        string source,
        string revision,
        IReadOnlyDictionary<string, byte[]> files,
        Func<string, string?> uriOf)
    {
        var problems = new List<string>();
        var evidence = new Dictionary<string, IReadOnlyList<GateEvidence>>(StringComparer.Ordinal);
        foreach (var (path, bytes) in files.OrderBy(f => f.Key, StringComparer.Ordinal))
        {
            string? id = null;
            if (path.StartsWith("evidence/", StringComparison.Ordinal) && path.EndsWith(".json", StringComparison.Ordinal))
            {
                id = System.IO.Path.GetFileNameWithoutExtension(path);
            }
            else if (TryParseAgentSubfolderFile(path, "evidence.json", out var agentId))
            {
                id = agentId;
            }

            if (id is null)
            {
                continue;
            }

            try
            {
                var pieces = JsonSerializer.Deserialize<List<GateEvidence>>(bytes, JsonOptions) ?? [];
                if (GatePolicy.ValidateEvidence(pieces) is { } error)
                {
                    problems.Add($"{path}: {error}");
                    continue;
                }

                evidence[id] = pieces;
            }
            catch (JsonException)
            {
                problems.Add($"{path}: not a JSON list of evidence.");
            }
        }

        var candidates = new List<(string Id, bool Retired, int Priority, string Path, byte[] Bytes)>();
        foreach (var (path, bytes) in files)
        {
            if (TryParseEntryPath(path, out var id, out var retired, out var priority))
            {
                candidates.Add((id, retired, priority, path, bytes));
            }
        }

        // Evaluate listed entries before retired ones (and subfolder layout before legacy flat files) so listed wins on conflict.
        var result = new Dictionary<string, CatalogUpstreamFile>(StringComparer.Ordinal);
        foreach (var (id, retired, _, path, bytes) in candidates
                     .OrderBy(c => c.Retired ? 1 : 0)
                     .ThenBy(c => c.Priority)
                     .ThenBy(c => c.Path, StringComparer.Ordinal))
        {
            CatalogEntry? entry;
            try
            {
                entry = CatalogEntryRules.Parse(Encoding.UTF8.GetString(bytes));
            }
            catch (JsonException)
            {
                entry = null;
            }

            if (CatalogEntryRules.Validate(entry, id) is { } invalid)
            {
                problems.Add($"{path}: {invalid}");
                continue;
            }

            if (result.TryGetValue(id, out var existing))
            {
                if (existing.Retired != retired)
                {
                    problems.Add($"{path}: the agent is both listed and retired upstream; the listed entry is used.");
                }

                continue;
            }

            var hash = $"sha256:{Convert.ToHexStringLower(SHA256.HashData(bytes))}";
            result[id] = new CatalogUpstreamFile(id, entry!, retired, hash, uriOf(path), evidence.GetValueOrDefault(id) ?? []);
        }

        return new CatalogUpstreamSnapshot(source, revision, [.. result.Values.OrderBy(f => f.Id, StringComparer.Ordinal)], problems);
    }

    private static bool TryParseEntryPath(string path, out string id, out bool retired, out int priority)
    {
        id = string.Empty;
        retired = false;
        priority = 0;

        var parts = path.Split('/');
        if (parts.Length == 2 && parts[1] == CatalogFolder.AgentFileName && parts[0] is not ("entries" or "retired" or "evidence"))
        {
            id = parts[0];
            retired = false;
            priority = 0;
            return true;
        }

        if (parts.Length == 3 && parts[0] == CatalogFolder.RetiredFolder && parts[2] == CatalogFolder.AgentFileName)
        {
            id = parts[1];
            retired = true;
            priority = 0;
            return true;
        }

        if (parts.Length == 2 && parts[1].EndsWith(".json", StringComparison.Ordinal) && parts[0] is "entries" or "retired")
        {
            id = System.IO.Path.GetFileNameWithoutExtension(parts[1]);
            retired = parts[0] == "retired";
            priority = 1;
            return true;
        }

        return false;
    }

    private static bool TryParseAgentSubfolderFile(string path, string fileName, out string id)
    {
        var parts = path.Split('/');
        if (parts.Length == 2 && parts[1] == fileName && parts[0] is not ("entries" or "retired" or "evidence"))
        {
            id = parts[0];
            return true;
        }

        id = string.Empty;
        return false;
    }

    private static HttpRequestMessage GitHubRequest(string url, string accept, string? token)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Accept.ParseAdd(accept);
        request.Headers.UserAgent.Add(new ProductInfoHeaderValue("dojo-host", "1.0"));
        request.Headers.Add("X-GitHub-Api-Version", "2022-11-28");
        if (!string.IsNullOrWhiteSpace(token))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }

        return request;
    }

    private static bool IsCatalogFile(string path) =>
        TryParseEntryPath(path, out _, out _, out _)
        || TryParseAgentSubfolderFile(path, "evidence.json", out _)
        || (path.StartsWith("evidence/", StringComparison.Ordinal)
            && path.IndexOf('/', "evidence/".Length) < 0
            && path.EndsWith(".json", StringComparison.Ordinal));

    private static string ContentHash(IReadOnlyDictionary<string, byte[]> files)
    {
        using var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        foreach (var (path, bytes) in files.OrderBy(f => f.Key, StringComparer.Ordinal))
        {
            sha.AppendData(Encoding.UTF8.GetBytes(path + "\n"));
            sha.AppendData(SHA256.HashData(bytes));
        }

        return Convert.ToHexStringLower(sha.GetHashAndReset());
    }

    private static string RefOf(CatalogUpstreamConfig config) => string.IsNullOrWhiteSpace(config.Ref) ? "main" : config.Ref.Trim();

    private static string DirectorySuffix(CatalogUpstreamConfig config) =>
        Normalize(config.Directory) is { Length: > 0 } dir ? $"/{dir}" : string.Empty;

    private static string Normalize(string? directory) => (directory ?? string.Empty).Trim().Trim('/');

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
}

/// <summary>The upstream could not be read; the message says why, in words the person can act on.</summary>
public sealed class CatalogUpstreamException(string message) : Exception(message);
