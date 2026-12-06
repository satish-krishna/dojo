using System.Text.Json;
using Dojo.Host.Gate;

namespace Dojo.Host.Catalog;

/// <summary>One difference between the upstream and this catalog: the change that would bring this one level, or why it waits.</summary>
public sealed record CatalogUpstreamChange(
    string Id,
    string Action,
    string? Name,
    string? LocalVersion,
    string? UpstreamVersion,
    string? Blocked);

/// <summary>The upstream as configured, and what a check found there.</summary>
public sealed record CatalogUpstreamCheck(
    CatalogUpstreamConfig? Config,
    string? Source,
    string? Revision,
    IReadOnlyList<CatalogUpstreamChange> Changes,
    IReadOnlyList<string> Problems);

/// <summary>A change a pull copied into the catalog.</summary>
public sealed record CatalogUpstreamApplied(string Id, string Action, string? Version);

/// <summary>What a pull did: the changes it copied in and the ones it left, with why.</summary>
public sealed record CatalogUpstreamPullResult(
    string Source,
    string Revision,
    IReadOnlyList<CatalogUpstreamApplied> Applied,
    IReadOnlyList<CatalogUpstreamChange> Skipped,
    IReadOnlyList<string> Problems);

/// <summary>A result, or an error with the HTTP status that explains it.</summary>
public sealed record CatalogUpstreamOutcome<T>(T? Value, string? Error, int StatusCode)
{
    public static CatalogUpstreamOutcome<T> Ok(T value) => new(value, null, 200);

    public static CatalogUpstreamOutcome<T> Fail(string error, int statusCode) => new(default, error, statusCode);
}

/// <summary>
/// Pulls the agent catalog from its upstream: a folder or a GitHub repository laid out like the catalog
/// (<c>entries/</c>, <c>retired/</c>, and optional <c>evidence/&lt;id&gt;.json</c> lists). The person chose the upstream
/// and trusts its own review, so a pull copies each difference (admit, update or retire) straight into the catalog,
/// without a Gate item, and records in the agent's history the file's link and sha256, the revision and the upstream's
/// evidence. An agent the upstream does not mention is left alone; one that waits on a change in the Gate is skipped.
/// The upstream's configuration is <c>upstream.json</c> in the catalog folder, which only the person may change.
/// </summary>
public sealed class CatalogUpstreamService(CatalogAdmissionService admission, CatalogUpstreamReader reader)
{
    public const string ConfigFile = "upstream.json";

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    public CatalogUpstreamConfig? ReadConfig()
    {
        var path = ConfigPath();
        if (path is null || !File.Exists(path))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<CatalogUpstreamConfig>(File.ReadAllText(path), JsonOptions);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public CatalogUpstreamOutcome<CatalogUpstreamConfig> SaveConfig(CatalogUpstreamConfig? config, GateActor actor)
    {
        if (!actor.IsPerson)
        {
            return CatalogUpstreamOutcome<CatalogUpstreamConfig>.Fail("Only the person can choose the catalog's upstream.", 403);
        }

        if (admission.Folder is null)
        {
            return CatalogUpstreamOutcome<CatalogUpstreamConfig>.Fail("No agent catalog folder is configured (Host:AgentCatalog:Path).", 503);
        }

        if (CatalogUpstreamReader.Validate(config) is { } invalid)
        {
            return CatalogUpstreamOutcome<CatalogUpstreamConfig>.Fail(invalid, 400);
        }

        var clean = config! with
        {
            Path = Trim(config.Path),
            Repository = Trim(config.Repository),
            Ref = Trim(config.Ref),
            Directory = Trim(config.Directory),
            TokenEnv = Trim(config.TokenEnv),
        };
        var path = ConfigPath()!;
        Directory.CreateDirectory(admission.Folder.Root);
        var temp = path + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(clean, JsonOptions) + "\n");
        File.Move(temp, path, overwrite: true);
        return CatalogUpstreamOutcome<CatalogUpstreamConfig>.Ok(clean);
    }

    public async Task<CatalogUpstreamOutcome<CatalogUpstreamCheck>> CheckAsync(CancellationToken cancellationToken)
    {
        if (admission.Unavailable is { } unavailable)
        {
            return CatalogUpstreamOutcome<CatalogUpstreamCheck>.Fail(unavailable, 503);
        }

        var config = ReadConfig();
        if (config is null)
        {
            return CatalogUpstreamOutcome<CatalogUpstreamCheck>.Ok(new CatalogUpstreamCheck(null, null, null, [], []));
        }

        var read = await ReadAsync(config, cancellationToken);
        if (read.Error is not null)
        {
            return CatalogUpstreamOutcome<CatalogUpstreamCheck>.Fail(read.Error, read.StatusCode);
        }

        var (snapshot, changes) = read.Value;
        return CatalogUpstreamOutcome<CatalogUpstreamCheck>.Ok(new CatalogUpstreamCheck(
            config, snapshot.Source, snapshot.Revision, [.. changes.Select(c => c.Change)], snapshot.Problems));
    }

    public async Task<CatalogUpstreamOutcome<CatalogUpstreamPullResult>> PullAsync(GateActor actor, CancellationToken cancellationToken)
    {
        if (admission.Unavailable is { } unavailable)
        {
            return CatalogUpstreamOutcome<CatalogUpstreamPullResult>.Fail(unavailable, 503);
        }

        var config = ReadConfig();
        if (config is null)
        {
            return CatalogUpstreamOutcome<CatalogUpstreamPullResult>.Fail("The catalog has no upstream yet.", 409);
        }

        var read = await ReadAsync(config, cancellationToken);
        if (read.Error is not null)
        {
            return CatalogUpstreamOutcome<CatalogUpstreamPullResult>.Fail(read.Error, read.StatusCode);
        }

        var (snapshot, changes) = read.Value;
        var applied = new List<CatalogUpstreamApplied>();
        var skipped = new List<CatalogUpstreamChange>();
        var now = DateTimeOffset.UtcNow.ToString("O");
        foreach (var (change, file) in changes)
        {
            if (change.Blocked is not null)
            {
                skipped.Add(change);
                continue;
            }

            var entry = change.Action == CatalogEntryRules.ActionRetire ? null : file.Entry;
            var pull = new CatalogUpstreamPull(
                change.Action,
                file.Entry.Version,
                snapshot.Source,
                snapshot.Revision,
                file.Uri,
                file.Hash,
                file.Evidence.Count == 0 ? null : file.Evidence,
                actor.Subject,
                now);
            if (await admission.SyncFromUpstreamAsync(change.Id, change.Action, entry, pull, cancellationToken) is { } refused)
            {
                skipped.Add(change with { Blocked = refused });
            }
            else
            {
                applied.Add(new CatalogUpstreamApplied(change.Id, change.Action, file.Entry.Version));
            }
        }

        return CatalogUpstreamOutcome<CatalogUpstreamPullResult>.Ok(
            new CatalogUpstreamPullResult(snapshot.Source, snapshot.Revision, applied, skipped, snapshot.Problems));
    }

    private async Task<CatalogUpstreamOutcome<(CatalogUpstreamSnapshot Snapshot, List<(CatalogUpstreamChange Change, CatalogUpstreamFile File)> Changes)>> ReadAsync(
        CatalogUpstreamConfig config,
        CancellationToken cancellationToken)
    {
        CatalogUpstreamSnapshot snapshot;
        try
        {
            snapshot = await reader.ReadAsync(config, cancellationToken);
        }
        catch (Exception ex) when (ex is CatalogUpstreamException or HttpRequestException or IOException or InvalidDataException or UnauthorizedAccessException)
        {
            return new(default, $"The upstream could not be read: {ex.Message}", 502);
        }

        var changes = new List<(CatalogUpstreamChange, CatalogUpstreamFile)>();
        foreach (var file in snapshot.Files)
        {
            if (await Compare(file, cancellationToken) is { } change)
            {
                changes.Add((change, file));
            }
        }

        return new((snapshot, changes), null, 200);
    }

    private async Task<CatalogUpstreamChange?> Compare(CatalogUpstreamFile file, CancellationToken cancellationToken)
    {
        var view = await admission.GetAsync(file.Id, cancellationToken);
        var status = view?.Status ?? CatalogAdmissionService.Unlisted;
        var local = view?.Entry;
        string? action = file.Retired
            ? status == CatalogAdmissionService.Admitted ? CatalogEntryRules.ActionRetire : null
            : status is CatalogAdmissionService.Unlisted or CatalogAdmissionService.Retired ? CatalogEntryRules.ActionAdmit
            : status == CatalogAdmissionService.Admitted && local is not null && CatalogEntryRules.Canonical(local) != CatalogEntryRules.Canonical(file.Entry) ? CatalogEntryRules.ActionUpdate
            : null;

        if (status is CatalogAdmissionService.Proposed or CatalogAdmissionService.ChangePending)
        {
            // A change in the Gate is the person's to decide; the upstream does not overtake it.
            var waiting = file.Retired ? CatalogEntryRules.ActionRetire
                : status == CatalogAdmissionService.ChangePending ? CatalogEntryRules.ActionUpdate
                : CatalogEntryRules.ActionAdmit;
            return new CatalogUpstreamChange(file.Id, waiting, file.Entry.Name, local?.Version, file.Entry.Version,
                $"Agent '{file.Id}' waits on a change in the Gate; decide that one first.");
        }

        return action is null
            ? null
            : new CatalogUpstreamChange(file.Id, action, file.Entry.Name, local?.Version, file.Entry.Version, null);
    }

    private string? ConfigPath() => admission.Folder is { } folder ? Path.Combine(folder.Root, ConfigFile) : null;

    private static string? Trim(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
