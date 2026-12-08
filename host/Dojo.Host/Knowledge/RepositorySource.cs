using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using Dojo.Host.Options;
using Microsoft.Extensions.Options;

namespace Dojo.Host.Knowledge;

/// <summary>Where a repository source's files are read from after a sync.</summary>
/// <param name="Root">The repository's working tree: the host's read clone, or the engineer's own folder.</param>
/// <param name="Head">The commit the working tree is at; null when it could not be read.</param>
/// <param name="Mode"><c>clone</c> when the host keeps the clone, <c>local</c> when it reads a folder in place.</param>
public sealed record RepositoryCheckout(string Root, string? Head, string Mode);

/// <summary>
/// A <c>repository</c> Knowledge Base source: a git repository whose context folder
/// (<c>intent/&lt;system&gt;/context/&lt;repository&gt;/</c>, written by the hoshin context skill) the Knowledge Base reads
/// as it is. A source is either a URL the host clones (into <c>Host:Knowledge:RepositoriesPath</c>/<c>&lt;systemId&gt;</c>/<c>read</c>,
/// following one branch, so the Knowledge Base shows only what is merged there), or, where
/// <c>Host:Knowledge:AllowLocalRepositories</c> is on (the desktop app), a folder on this machine read in place.
/// A token for a private repository comes from a server-side auth profile and reaches git through its environment,
/// never its command line or the clone's configuration.
/// </summary>
public sealed partial class RepositorySource
{
    public const string Type = "repository";
    private static readonly TimeSpan GitTimeout = TimeSpan.FromMinutes(10);

    private readonly KnowledgeOptions _options;
    private readonly string _repositoriesPath;

    public RepositorySource(IOptions<DojoHostOptions> hostOptions, IHostEnvironment env)
        : this(hostOptions.Value.Knowledge, env.ContentRootPath)
    {
    }

    public RepositorySource(KnowledgeOptions options, string contentRoot)
    {
        _options = options;
        _repositoriesPath = !string.IsNullOrWhiteSpace(options.RepositoriesPath)
            ? Path.GetFullPath(Path.Combine(contentRoot, options.RepositoriesPath))
            : !string.IsNullOrWhiteSpace(options.CachePath)
                ? Path.GetFullPath(Path.Combine(contentRoot, options.CachePath, "repositories"))
                : Path.Combine(Path.GetTempPath(), "dojo-host", "repositories");
    }

    /// <summary>Whether a folder on this machine may be a source, and a <c>file://</c> URL may be cloned.</summary>
    public bool AllowsLocal => _options.AllowLocalRepositories;

    /// <summary>The folder the host keeps a source's clones in.</summary>
    public string SourceFolder(string systemId) => Path.Combine(_repositoriesPath, systemId);

    /// <summary>
    /// Checks a <c>repository</c> source's settings, without options: an <c>https://</c> or <c>file://</c> URL with no
    /// credentials in it, or an absolute folder path, and a branch name git would take.
    /// </summary>
    public static string? ValidateConfig(string baseLocation, string? branch)
    {
        if (IsUrl(baseLocation))
        {
            if (!Uri.TryCreate(baseLocation, UriKind.Absolute, out var uri))
                return "Repository URL is not a valid URL.";
            if (!string.IsNullOrEmpty(uri.UserInfo))
                return "Repository URL must not carry credentials; name an authProfileRef whose token the host holds.";
        }
        else if (!Path.IsPathFullyQualified(baseLocation))
        {
            return "Repository baseLocation must be an https:// URL or an absolute folder path.";
        }

        if (branch is not null && (!BranchRegex().IsMatch(branch) || branch.Contains("..", StringComparison.Ordinal)))
            return $"'{branch}' is not a branch name.";
        return null;
    }

    /// <summary>The objection to a source this host will not read, or null: a folder or a <c>file://</c> URL needs <see cref="AllowsLocal"/>.</summary>
    public string? Refusal(KnowledgeDistributionConfig config)
    {
        var location = config.BaseLocation;
        if (location.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return null;
        return AllowsLocal
            ? null
            : "This host reads only https:// repositories; a folder on this machine is a source in the desktop app.";
    }

    /// <summary>
    /// Brings the source's working tree up to date and says where it is: clones the URL the first time, then fetches
    /// the branch and resets the read clone to it; a local folder is read as it is.
    /// </summary>
    public async Task<(RepositoryCheckout? Checkout, string? Error)> SyncAsync(
        string systemId, KnowledgeDistributionConfig config, CancellationToken ct)
    {
        var refusal = Refusal(config);
        if (refusal is not null) return (null, refusal);

        if (!IsUrl(config.BaseLocation))
        {
            if (!Directory.Exists(config.BaseLocation))
                return (null, $"Folder '{config.BaseLocation}' does not exist.");
            var head = await RunGitAsync(config.BaseLocation, null, ct, "rev-parse", "HEAD");
            return (new RepositoryCheckout(config.BaseLocation, head.Ok ? head.Output.Trim() : null, "local"), null);
        }

        var auth = AuthEnvironment(config);
        var readDir = Path.Combine(SourceFolder(systemId), "read");
        if (!Directory.Exists(Path.Combine(readDir, ".git")))
        {
            Directory.CreateDirectory(SourceFolder(systemId));
            if (Directory.Exists(readDir)) Directory.Delete(readDir, recursive: true);
            var args = new List<string> { "clone", "--quiet", "--filter=blob:none", "--no-tags" };
            if (config.Channel is not null) args.AddRange(["--branch", config.Channel]);
            args.AddRange(["--", config.BaseLocation, readDir]);
            var clone = await RunGitAsync(SourceFolder(systemId), auth, ct, [.. args]);
            if (!clone.Ok) return (null, $"Could not clone the repository: {clone.Error}");
        }
        else
        {
            var fetch = await RunGitAsync(readDir, auth, ct, "fetch", "--quiet", "--no-tags", "origin", config.Channel ?? "HEAD");
            if (!fetch.Ok) return (null, $"Could not fetch the repository: {fetch.Error}");
            var reset = await RunGitAsync(readDir, null, ct, "reset", "--quiet", "--hard", "FETCH_HEAD");
            if (!reset.Ok) return (null, $"Could not update the read clone: {reset.Error}");
        }

        var rev = await RunGitAsync(readDir, null, ct, "rev-parse", "HEAD");
        return (new RepositoryCheckout(readDir, rev.Ok ? rev.Output.Trim() : null, "clone"), null);
    }

    /// <summary>
    /// The working tree hoshin and Kata work in for a source: a full clone the host keeps beside the read clone
    /// (<c>&lt;systemId&gt;/work</c>), so a change's branches and uncommitted documents never reach what the Knowledge Base
    /// reads; a local folder is its own working tree. An existing work clone is fetched, never reset: it holds work in
    /// progress.
    /// </summary>
    public async Task<(string? Root, string? Error)> WorkTreeAsync(
        string systemId, KnowledgeDistributionConfig config, CancellationToken ct)
    {
        var refusal = Refusal(config);
        if (refusal is not null) return (null, refusal);
        if (!IsUrl(config.BaseLocation))
        {
            return Directory.Exists(config.BaseLocation)
                ? (config.BaseLocation, null)
                : (null, $"Folder '{config.BaseLocation}' does not exist.");
        }

        var auth = AuthEnvironment(config);
        var workDir = Path.Combine(SourceFolder(systemId), "work");
        if (!Directory.Exists(Path.Combine(workDir, ".git")))
        {
            Directory.CreateDirectory(SourceFolder(systemId));
            if (Directory.Exists(workDir)) Directory.Delete(workDir, recursive: true);
            var args = new List<string> { "clone", "--quiet" };
            if (config.Channel is not null) args.AddRange(["--branch", config.Channel]);
            args.AddRange(["--", config.BaseLocation, workDir]);
            var clone = await RunGitAsync(SourceFolder(systemId), auth, ct, [.. args]);
            if (!clone.Ok) return (null, $"Could not clone the repository: {clone.Error}");
        }
        else
        {
            // Best effort: a stale work clone still opens, and the hoshin skills fetch what they need.
            await RunGitAsync(workDir, auth, ct, "fetch", "--quiet", "origin");
        }
        return (workDir, null);
    }

    /// <summary>The working tree a source was last synced to, without touching the network; null before the first sync.</summary>
    public RepositoryCheckout? Existing(string systemId, KnowledgeDistributionConfig config)
    {
        if (Refusal(config) is not null) return null;
        if (!IsUrl(config.BaseLocation))
            return Directory.Exists(config.BaseLocation) ? new RepositoryCheckout(config.BaseLocation, null, "local") : null;
        var readDir = Path.Combine(SourceFolder(systemId), "read");
        return Directory.Exists(Path.Combine(readDir, ".git")) ? new RepositoryCheckout(readDir, null, "clone") : null;
    }

    /// <summary>The commit a working tree is at, read locally; null when git cannot tell.</summary>
    public async Task<string?> SyncedHeadAsync(RepositoryCheckout checkout, CancellationToken ct)
    {
        var rev = await RunGitAsync(checkout.Root, null, ct, "rev-parse", "HEAD");
        return rev.Ok ? rev.Output.Trim() : null;
    }

    /// <summary>The commit the source's branch is at upstream (<c>git ls-remote</c>), or the folder's own head for a local source.</summary>
    public async Task<(string? Head, string? Error)> RemoteHeadAsync(KnowledgeDistributionConfig config, CancellationToken ct)
    {
        var refusal = Refusal(config);
        if (refusal is not null) return (null, refusal);
        if (!IsUrl(config.BaseLocation))
        {
            var head = await RunGitAsync(config.BaseLocation, null, ct, "rev-parse", "HEAD");
            return head.Ok ? (head.Output.Trim(), null) : (null, head.Error);
        }

        var target = config.Channel is null ? "HEAD" : $"refs/heads/{config.Channel}";
        var ls = await RunGitAsync(Path.GetTempPath(), AuthEnvironment(config), ct, "ls-remote", "--", config.BaseLocation, target);
        if (!ls.Ok) return (null, ls.Error);
        var first = ls.Output.Split('\n', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        var sha = first?.Split('\t')[0].Trim();
        return string.IsNullOrWhiteSpace(sha) ? (null, $"Branch '{config.Channel ?? "HEAD"}' was not found upstream.") : (sha, null);
    }

    /// <summary>
    /// The context folder of <paramref name="repository"/> in a working tree: <c>intent/&lt;system&gt;/context/&lt;repository&gt;/</c>,
    /// the first system folder (by name) that has one; null when the repository has none yet.
    /// </summary>
    public static string? FindContextFolder(string root, string repository)
    {
        var intent = Path.Combine(root, "intent");
        if (!Directory.Exists(intent)) return null;
        foreach (var systemDir in Directory.EnumerateDirectories(intent).Order(StringComparer.Ordinal))
        {
            var candidate = Path.Combine(systemDir, "context", repository);
            if (ContextFolderReader.IsContextFolder(candidate)) return candidate;
        }
        return null;
    }

    private static bool IsUrl(string location) =>
        location.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
        location.StartsWith("file://", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// A token from the source's auth profile as git environment configuration (<c>GIT_CONFIG_*</c>), so it stays off
    /// the command line, out of the clone's <c>.git/config</c> and out of the remote URL.
    /// </summary>
    private Dictionary<string, string>? AuthEnvironment(KnowledgeDistributionConfig config)
    {
        var (token, username, _) = KnowledgeDistributionRegistry.ResolveAuth(
            _options, config.AuthProfileRef, "DOJO_GITHUB_TOKEN", "GITHUB_TOKEN");
        if (string.IsNullOrWhiteSpace(token)) return null;
        var basic = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{username ?? "x-access-token"}:{token}"));
        return new Dictionary<string, string>
        {
            ["GIT_CONFIG_COUNT"] = "1",
            ["GIT_CONFIG_KEY_0"] = "http.extraHeader",
            ["GIT_CONFIG_VALUE_0"] = $"Authorization: Basic {basic}",
        };
    }

    private sealed record GitResult(bool Ok, string Output, string Error);

    private static async Task<GitResult> RunGitAsync(
        string workdir, IReadOnlyDictionary<string, string>? env, CancellationToken ct, params string[] args)
    {
        var psi = new ProcessStartInfo("git")
        {
            WorkingDirectory = workdir,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var arg in args) psi.ArgumentList.Add(arg);
        psi.Environment["GIT_TERMINAL_PROMPT"] = "0";
        psi.Environment["GCM_INTERACTIVE"] = "never";
        if (env is not null)
        {
            foreach (var (key, value) in env) psi.Environment[key] = value;
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(GitTimeout);
        Process process;
        try
        {
            process = Process.Start(psi) ?? throw new InvalidOperationException("git did not start.");
        }
        catch (Exception ex)
        {
            return new GitResult(false, string.Empty, $"git could not start ({ex.Message}). Install git on the host's PATH.");
        }

        using (process)
        {
            var stdout = process.StandardOutput.ReadToEndAsync(timeout.Token);
            var stderr = process.StandardError.ReadToEndAsync(timeout.Token);
            try
            {
                await process.WaitForExitAsync(timeout.Token);
                var output = await stdout;
                var error = await stderr;
                return new GitResult(process.ExitCode == 0, output, Redact(error.Trim()));
            }
            catch (OperationCanceledException)
            {
                try { process.Kill(entireProcessTree: true); } catch { }
                return new GitResult(false, string.Empty, ct.IsCancellationRequested ? "Cancelled." : "git timed out.");
            }
        }
    }

    /// <summary>Removes anything that looks like credentials from git's error text before it reaches a person.</summary>
    private static string Redact(string text) => UserInfoRegex().Replace(text, "$1***@");

    [GeneratedRegex(@"^[A-Za-z0-9._][A-Za-z0-9._/-]*$")]
    private static partial Regex BranchRegex();

    [GeneratedRegex(@"(https?://)[^/@\s]+@")]
    private static partial Regex UserInfoRegex();
}

/// <summary>
/// The upstream probe of a <c>repository</c> source: whether its branch has moved past the commit the read clone is at.
/// A pull is a git sync, which <see cref="KnowledgeService"/> does itself, so this provider has no package to download.
/// </summary>
public sealed class RepositoryDistributionProvider(RepositorySource repositories) : IKnowledgeDistributionProvider
{
    public string Type => RepositorySource.Type;

    public async Task<KnowledgeUpstreamProbe> CheckLatestAsync(
        string systemId,
        string? localVersion,
        string? localSha256,
        KnowledgeDistributionConfig config,
        CancellationToken ct)
    {
        var (upstream, error) = await repositories.RemoteHeadAsync(config, ct);
        if (upstream is null)
        {
            return new KnowledgeUpstreamProbe(systemId, Type, "unreachable", localVersion, null, null, null, null,
                config.BrowseUrl, error ?? "The repository could not be reached.");
        }

        var checkout = repositories.Existing(systemId, config);
        var local = checkout is null ? null : await repositories.SyncedHeadAsync(checkout, ct);

        var status = local is not null && string.Equals(local, upstream, StringComparison.OrdinalIgnoreCase)
            ? "up-to-date"
            : "update-available";
        var detail = status == "up-to-date"
            ? $"The read clone is at {Short(upstream)}, the branch's latest commit."
            : local is null
                ? $"Not pulled yet; the branch is at {Short(upstream)}."
                : $"The branch moved from {Short(local)} to {Short(upstream)}.";
        return new KnowledgeUpstreamProbe(systemId, Type, status, localVersion, Short(upstream), null, null, null,
            config.BrowseUrl, detail);
    }

    public Task<KnowledgeDistributionDownload> DownloadPackageAsync(
        string systemId, KnowledgeDistributionConfig config, CancellationToken ct) =>
        Task.FromResult(new KnowledgeDistributionDownload(null, null, null,
            "A repository source is pulled with git, not downloaded as a package."));

    private static string Short(string sha) => sha.Length > 12 ? sha[..12] : sha;
}
