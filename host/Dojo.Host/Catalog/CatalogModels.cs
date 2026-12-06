using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Dojo.Host.Gate;

namespace Dojo.Host.Catalog;

/// <summary>Who answers for an agent in the catalog.</summary>
public sealed record CatalogOwner(string Name, string? Contact);

/// <summary>Where the agent's Claude Code plugin comes from: a marketplace or repository reference, pinned by ref and hash.</summary>
public sealed record CatalogPlugin(string Source, string? Ref, string? Hash);

/// <summary>
/// One agent in the catalog (<c>host/schemas/catalog-entry.schema.json</c>): a packaged role, its plugin, and who owns it.
/// The entry describes the agent; the evidence that it works (evals, the owner's sign-off) travels with each proposal to
/// the Gate, not inside the entry.
/// </summary>
public sealed record CatalogEntry(
    int SchemaVersion,
    string Id,
    string Name,
    string Version,
    string Summary,
    string? Description,
    CatalogOwner Owner,
    CatalogPlugin Plugin,
    IReadOnlyList<string>? Skills,
    IReadOnlyList<string>? Tools,
    IReadOnlyList<string>? Tags);

/// <summary>
/// A change to the catalog, proposed by an agent or the person: <c>admit</c> a new or retired agent, <c>update</c> an
/// admitted one, or <c>retire</c> it. Admit and update carry the whole entry; retire carries none.
/// </summary>
public sealed record CatalogProposalRequest(string Action, CatalogEntry? Entry, string? Note)
{
    public IReadOnlyList<GateEvidence>? Evidence { get; init; }
}

/// <summary>The change an entry is waiting on, as its admission statechart records it.</summary>
public sealed record CatalogPendingChange(
    string Action,
    CatalogEntry? Entry,
    string DraftRef,
    string DraftHash,
    string? Note,
    string ProposedBy,
    string ProposedAt);

/// <summary>
/// One entry as the catalog API shows it: where its admission stands (<c>unlisted</c>, <c>proposed</c>, <c>admitted</c>,
/// <c>change_pending</c> or <c>retired</c>), the entry as the catalog holds it (null until first admitted), the change it
/// waits on, and its latest Gate item.
/// </summary>
public sealed record CatalogEntryView(
    string Id,
    string Status,
    CatalogEntry? Entry,
    CatalogPendingChange? Pending,
    string? GateItemId,
    string? GateStatus);

/// <summary>The result of a proposal: the entry's view and the Gate item now waiting for the person.</summary>
public sealed record CatalogProposalOutcome(CatalogEntryView? Entry, GateSubmissionRecord? GateItem, string? Error, int StatusCode)
{
    public static CatalogProposalOutcome Fail(string error, int statusCode) => new(null, null, error, statusCode);
}

/// <summary>Validation and the canonical form a draft hash is taken over.</summary>
public static partial class CatalogEntryRules
{
    public const int SchemaVersion = 1;
    public const string ActionAdmit = "admit";
    public const string ActionUpdate = "update";
    public const string ActionRetire = "retire";

    private static readonly JsonSerializerOptions CanonicalOptions = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        WriteIndented = true,
    };

    [GeneratedRegex("^[a-z0-9]+(-[a-z0-9]+)*$")]
    private static partial Regex IdPattern();

    [GeneratedRegex(@"^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$")]
    private static partial Regex VersionPattern();

    public static bool IsValidId(string? id) => !string.IsNullOrWhiteSpace(id) && id.Length <= 64 && IdPattern().IsMatch(id);

    /// <summary>The first problem with an entry, or null when it can be proposed.</summary>
    public static string? Validate(CatalogEntry? entry, string entryId)
    {
        if (entry is null)
        {
            return "This change needs the whole entry.";
        }

        if (entry.SchemaVersion != SchemaVersion)
        {
            return $"schemaVersion must be {SchemaVersion}.";
        }

        if (!string.Equals(entry.Id, entryId, StringComparison.Ordinal))
        {
            return $"The entry's id '{entry.Id}' does not match '{entryId}'.";
        }

        if (string.IsNullOrWhiteSpace(entry.Name) || entry.Name.Length > 120)
        {
            return "name is required and must be under 120 characters.";
        }

        if (string.IsNullOrWhiteSpace(entry.Version) || !VersionPattern().IsMatch(entry.Version))
        {
            return "version must be a semantic version such as 1.0.0.";
        }

        if (string.IsNullOrWhiteSpace(entry.Summary) || entry.Summary.Length > 400)
        {
            return "summary is required and must be under 400 characters.";
        }

        if (entry.Owner is null || string.IsNullOrWhiteSpace(entry.Owner.Name))
        {
            return "owner.name is required, so every agent has someone who answers for it.";
        }

        if (entry.Plugin is null || string.IsNullOrWhiteSpace(entry.Plugin.Source))
        {
            return "plugin.source is required.";
        }

        foreach (var list in new[] { entry.Skills, entry.Tools, entry.Tags })
        {
            if (list is not null && list.Any(string.IsNullOrWhiteSpace))
            {
                return "skills, tools and tags cannot hold empty names.";
            }
        }

        return null;
    }

    /// <summary>The text the catalog stores for an entry, and the text its draft hash covers.</summary>
    public static string Canonical(CatalogEntry entry) => JsonSerializer.Serialize(entry, CanonicalOptions) + "\n";

    public static string DraftHash(string action, CatalogEntry? entry, string entryId)
    {
        var text = $"{action}:{entryId}:{(entry is null ? string.Empty : Canonical(entry))}";
        return $"sha256:{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)))}";
    }

    public static CatalogEntry? Parse(string text) => JsonSerializer.Deserialize<CatalogEntry>(text, CanonicalOptions);
}
