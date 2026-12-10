using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using Dojo.Host.Options;
using Microsoft.Extensions.Options;

namespace Dojo.Host.Changes;

/// <summary>One cloned repository in Dojo's <c>repos/</c> folder, worked in the Hoshin SDLC changes module.</summary>
public sealed record ClonedRepository(
    string Id,
    string Name,
    string RemoteUrl,
    string? Branch,
    string? Head,
    string Path,
    string ClonedAt);

/// <summary>Request to clone a user-supplied Git repository URL into <c>&lt;dataDir&gt;/repos/&lt;id&gt;/</c>.</summary>
public sealed record CloneRepositoryRequest(
    string Url,
    string? Name = null,
    string? Branch = null,
    string? TokenEnv = null);

/// <summary>Outcome of cloning or reading a repository.</summary>
public sealed record CloneRepositoryOutcome(ClonedRepository? Repository, string? Error, int StatusCode)
{
    public static CloneRepositoryOutcome Ok(ClonedRepository repo) => new(repo, null, 201);

    public static CloneRepositoryOutcome Fail(string error, int statusCode) => new(null, error, statusCode);
}

/// <summary>
/// Manages Git repositories cloned into <c>&lt;dataDir&gt;/repos/&lt;repo-id&gt;/</c> for Hoshin SDLC changes.
/// Every repository is cloned from a user-supplied URL into its own subfolder under <c>repos/</c>, so a browser
/// names repositories by their slug id rather than arbitrary host filesystem paths.
/// </summary>
public sealed partial class ChangesRepositoryService
{
    private static readonly TimeSpan GitTimeout = TimeSpan.FromMinutes(10);

    private readonly ReposOptions _options;
    private readonly string _reposRoot;

    public ChangesRepositoryService(IOptions<DojoHostOptions> hostOptions, IHostEnvironment env)
    {
        var opts = hostOptions.Value;
        _options = opts.Repos;
        _reposRoot = DojoDataPaths.ResolveReposPath(opts, env);
    }

    public string ReposRoot => _reposRoot;

    public bool AllowsLocalUrls => _options.AllowLocalUrls;

    public static bool IsValidId(string? id) =>
        !string.IsNullOrWhiteSpace(id) && id.Length <= 64 && IdRegex().IsMatch(id);

    /// <summary>Resolves the working tree path for a cloned repository id, or null when not found.</summary>
    public string? ResolveWorkTree(string repoId)
    {
        if (!IsValidId(repoId)) return null;
        var dir = Path.Combine(_reposRoot, repoId);
        return Directory.Exists(Path.Combine(dir, ".git")) ? dir : null;
    }

    /// <summary>Lists every Git repository cloned directly under <c>repos/</c>.</summary>
    public async Task<IReadOnlyList<ClonedRepository>> ListAsync(CancellationToken ct)
    {
        if (!Directory.Exists(_reposRoot)) return [];

        var list = new List<ClonedRepository>();
        foreach (var dir in Directory.EnumerateDirectories(_reposRoot).Order(StringComparer.Ordinal))
        {
            var id = Path.GetFileName(dir);
            if (!IsValidId(id) || !Directory.Exists(Path.Combine(dir, ".git")))
            {
                continue;
            }

            list.Add(await InspectRepositoryAsync(id, dir, ct));
        }

        return list;
    }

    /// <summary>Validates and clones a Git repository URL into <c>&lt;reposRoot&gt;/&lt;id&gt;/</c>.</summary>
    public async Task<CloneRepositoryOutcome> CloneAsync(CloneRepositoryRequest request, CancellationToken ct)
    {
        var url = (request.Url ?? string.Empty).Trim();
        var branch = string.IsNullOrWhiteSpace(request.Branch) ? null : request.Branch.Trim();
        var tokenEnv = string.IsNullOrWhiteSpace(request.TokenEnv) ? null : request.TokenEnv.Trim();

        if (ValidateUrl(url, out var refusalStatus) is { } urlError)
        {
            return CloneRepositoryOutcome.Fail(urlError, refusalStatus);
        }

        if (branch is not null && (!BranchRegex().IsMatch(branch) || branch.Contains("..", StringComparison.Ordinal)))
        {
            return CloneRepositoryOutcome.Fail($"'{branch}' is not a valid branch name.", 400);
        }

        if (tokenEnv is not null && !EnvPattern().IsMatch(tokenEnv))
        {
            return CloneRepositoryOutcome.Fail("tokenEnv must name an environment variable such as GITHUB_TOKEN.", 400);
        }

        var id = DeriveSlug(request.Name, url);
        if (!IsValidId(id))
        {
            return CloneRepositoryOutcome.Fail(
                "Could not derive a valid folder name from the repository URL; provide a lowercase kebab-case name (for example my-service).",
                400);
        }

        var targetDir = Path.Combine(_reposRoot, id);
        if (Directory.Exists(targetDir))
        {
            return CloneRepositoryOutcome.Fail(
                $"A repository named '{id}' already exists in the repos folder. Open it directly or pick another folder name.",
                409);
        }

        Directory.CreateDirectory(_reposRoot);

        var auth = BuildAuthEnvironment(url, tokenEnv);
        var args = new List<string> { "clone", "--quiet" };
        if (branch is not null) args.AddRange(["--branch", branch]);
        args.AddRange(["--", url, targetDir]);

        var clone = await RunGitAsync(_reposRoot, auth, ct, [.. args]);
        if (!clone.Ok)
        {
            try { if (Directory.Exists(targetDir)) Directory.Delete(targetDir, recursive: true); } catch { }
            return CloneRepositoryOutcome.Fail($"Could not clone the repository: {clone.Error}", 502);
        }

        var repo = await InspectRepositoryAsync(id, targetDir, ct);
        return CloneRepositoryOutcome.Ok(repo);
    }

    private string? ValidateUrl(string url, out int statusCode)
    {
        statusCode = 400;
        if (string.IsNullOrWhiteSpace(url))
        {
            return "A repository URL is required.";
        }

        if (url.StartsWith('-'))
        {
            return "Repository URL is not valid.";
        }

        if (ScpGitRegex().IsMatch(url))
        {
            return null;
        }

        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri))
        {
            return "Repository URL must be an https://, ssh://, or git@host:owner/repo URL.";
        }

        if (uri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase))
        {
            if (!string.IsNullOrEmpty(uri.UserInfo))
            {
                return "Repository URL must not embed credentials; pass tokenEnv to read a token from the host environment.";
            }

            return null;
        }

        if (uri.Scheme.Equals("ssh", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        if (uri.Scheme.Equals("file", StringComparison.OrdinalIgnoreCase))
        {
            if (!AllowsLocalUrls)
            {
                statusCode = 403;
                return "This host only clones https:// or ssh:// repositories; file:// URLs are enabled in desktop mode.";
            }

            return null;
        }

        return "Repository URL must use https://, ssh://, or git@host:owner/repo.";
    }

    public static string DeriveSlug(string? explicitName, string url)
    {
        var raw = !string.IsNullOrWhiteSpace(explicitName)
            ? explicitName.Trim()
            : ExtractRepoNameFromUrl(url);

        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        if (raw.EndsWith(".git", StringComparison.OrdinalIgnoreCase))
        {
            raw = raw[..^4];
        }

        var sb = new StringBuilder();
        var prevDash = false;
        foreach (var ch in raw.ToLowerInvariant())
        {
            if (char.IsAsciiLetterOrDigit(ch))
            {
                sb.Append(ch);
                prevDash = false;
            }
            else if (!prevDash && sb.Length > 0)
            {
                sb.Append('-');
                prevDash = true;
            }
        }

        var slug = sb.ToString().Trim('-');
        return slug.Length > 64 ? slug[..64].TrimEnd('-') : slug;
    }

    private static string ExtractRepoNameFromUrl(string url)
    {
        var trimmed = url.Trim().TrimEnd('/');
        if (Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
        {
            var segments = uri.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
            if (segments.Length > 0) return Uri.UnescapeDataString(segments[^1]);
        }

        var colon = trimmed.IndexOf(':', StringComparison.Ordinal);
        if (colon > 0 && colon < trimmed.Length - 1)
        {
            var pathPart = trimmed[(colon + 1)..];
            var segments = pathPart.Split('/', StringSplitOptions.RemoveEmptyEntries);
            if (segments.Length > 0) return segments[^1];
        }

        return string.Empty;
    }

    private static Dictionary<string, string>? BuildAuthEnvironment(string url, string? tokenEnv)
    {
        if (string.IsNullOrWhiteSpace(tokenEnv) || !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var token = Environment.GetEnvironmentVariable(tokenEnv);
        if (string.IsNullOrWhiteSpace(token)) return null;

        var basic = Convert.ToBase64String(Encoding.UTF8.GetBytes($"x-access-token:{token}"));
        return new Dictionary<string, string>
        {
            ["GIT_CONFIG_COUNT"] = "1",
            ["GIT_CONFIG_KEY_0"] = "http.extraHeader",
            ["GIT_CONFIG_VALUE_0"] = $"Authorization: Basic {basic}",
        };
    }

    private static async Task<ClonedRepository> InspectRepositoryAsync(string id, string dir, CancellationToken ct)
    {
        var remote = await RunGitAsync(dir, null, ct, "remote", "get-url", "origin");
        var branch = await RunGitAsync(dir, null, ct, "rev-parse", "--abbrev-ref", "HEAD");
        var head = await RunGitAsync(dir, null, ct, "rev-parse", "--short", "HEAD");
        var created = Directory.GetCreationTimeUtc(dir);
        return new ClonedRepository(
            Id: id,
            Name: id,
            RemoteUrl: remote.Ok ? remote.Output.Trim() : string.Empty,
            Branch: branch.Ok ? branch.Output.Trim() : null,
            Head: head.Ok ? head.Output.Trim() : null,
            Path: dir,
            ClonedAt: new DateTimeOffset(DateTime.SpecifyKind(created, DateTimeKind.Utc)).ToString("O"));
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
        if (env is not null)
        {
            foreach (var (key, value) in env) psi.Environment[key] = value;
        }

        try
        {
            using var proc = Process.Start(psi) ?? throw new InvalidOperationException("git did not start.");
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(GitTimeout);
            var stdoutTask = proc.StandardOutput.ReadToEndAsync(timeout.Token);
            var stderrTask = proc.StandardError.ReadToEndAsync(timeout.Token);
            try
            {
                await proc.WaitForExitAsync(timeout.Token);
            }
            catch (OperationCanceledException)
            {
                try { proc.Kill(entireProcessTree: true); } catch { }
                throw;
            }

            var stdout = await stdoutTask;
            var stderr = await stderrTask;
            return proc.ExitCode == 0
                ? new GitResult(true, stdout, string.Empty)
                : new GitResult(false, stdout, string.IsNullOrWhiteSpace(stderr) ? $"git exited with code {proc.ExitCode}" : stderr.Trim());
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception or OperationCanceledException)
        {
            return new GitResult(false, string.Empty, ex.Message);
        }
    }

    [GeneratedRegex("^[a-z0-9]+(-[a-z0-9]+)*$")]
    private static partial Regex IdRegex();

    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._/\-]*$")]
    private static partial Regex BranchRegex();

    [GeneratedRegex("^[A-Z_][A-Z0-9_]*$")]
    private static partial Regex EnvPattern();

    [GeneratedRegex(@"^git@[A-Za-z0-9._\-]+:[A-Za-z0-9._/\-]+$")]
    private static partial Regex ScpGitRegex();
}
