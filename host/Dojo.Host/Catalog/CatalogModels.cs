using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Dojo.Host.Gate;

namespace Dojo.Host.Catalog;

/// <summary>Who answers for an agent in the catalog.</summary>
public sealed record CatalogOwner(string Name, string? Contact);

/// <summary>The Claude Code plugin an agent ships as, when it ships as one: a marketplace or repository reference, pinned by ref and hash.</summary>
public sealed record CatalogPlugin(string Source, string? Ref, string? Hash);

/// <summary>One skill the agent carries: where it comes from (a repository path or a marketplace entry), pinned by ref and hash.</summary>
public sealed record CatalogSkill(string Name, string Source, string? Ref, string? Hash);

/// <summary>
/// One MCP server the agent uses. It is described in the agent itself, because two agents may use different tools from the
/// same server. <c>Transport</c> is <c>stdio</c> (Source names the package or repository to run) or <c>http</c> (Source is
/// the URL). <c>Tools</c> is the allowlist of the server's tools this agent may call; null means all of them. <c>Env</c>
/// names the environment variables the server needs; the catalog never holds their values.
/// </summary>
public sealed record CatalogMcpServer(
    string Name,
    string Transport,
    string Source,
    string? Ref,
    string? Hash,
    IReadOnlyList<string>? Tools,
    IReadOnlyList<string>? Env);

/// <summary>
/// One agent in the catalog (<c>host/schemas/catalog-entry.schema.json</c>): the skills and MCP servers it is made of, each
/// pinned, who answers for it, and the plugin it ships as when there is one. The entry describes the agent; the evidence
/// that it works (evals, the owner's sign-off) travels with each proposal to the Gate, not inside the entry.
/// </summary>
public sealed record CatalogEntry(
    int SchemaVersion,
    string Id,
    string Name,
    string Version,
    string Summary,
    string? Description,
    CatalogOwner Owner,
    IReadOnlyList<CatalogSkill>? Skills,
    IReadOnlyList<CatalogMcpServer>? McpServers,
    CatalogPlugin? Plugin,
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
/// waits on, its latest Gate item, and the changes pulled into it from the upstream (oldest first).
/// </summary>
public sealed record CatalogEntryView(
    string Id,
    string Status,
    CatalogEntry? Entry,
    CatalogPendingChange? Pending,
    string? GateItemId,
    string? GateStatus,
    IReadOnlyList<CatalogUpstreamPull>? Pulls = null);

/// <summary>
/// One change copied into the catalog from its upstream: what it did, where from (source, pinned revision, the file's
/// link and sha256), the upstream's own evidence for that version, and who pulled it when.
/// </summary>
public sealed record CatalogUpstreamPull(
    string Action,
    string? Version,
    string Source,
    string Revision,
    string? Uri,
    string Hash,
    IReadOnlyList<GateEvidence>? Evidence,
    string PulledBy,
    string PulledAt);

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

        var skills = entry.Skills ?? [];
        var servers = entry.McpServers ?? [];
        if (skills.Count == 0 && servers.Count == 0)
        {
            return "An agent needs at least one skill or MCP server.";
        }

        if (skills.FirstOrDefault(s => s is null || !IsValidName(s.Name) || string.IsNullOrWhiteSpace(s.Source)) is { } badSkill)
        {
            return $"Skill '{badSkill?.Name}' needs a name (lowercase words joined by hyphens) and a source.";
        }

        if (Duplicate(skills.Select(s => s.Name)) is { } skillTwice)
        {
            return $"Skill '{skillTwice}' is listed twice.";
        }

        foreach (var server in servers)
        {
            if (server is null || !IsValidName(server.Name) || string.IsNullOrWhiteSpace(server.Source))
            {
                return $"MCP server '{server?.Name}' needs a name (lowercase words joined by hyphens) and a source.";
            }

            if (server.Transport is not ("stdio" or "http"))
            {
                return $"MCP server '{server.Name}' has transport '{server.Transport}'; use 'stdio' or 'http'.";
            }

            if (server.Transport == "http" && !IsHttpUrl(server.Source))
            {
                return $"MCP server '{server.Name}' uses http, so its source must be an http or https URL.";
            }

            if (server.Tools is { } tools && (tools.Count == 0 || tools.Any(string.IsNullOrWhiteSpace) || Duplicate(tools) is not null))
            {
                return $"MCP server '{server.Name}' lists its tools wrongly: leave tools out to allow all of them, or name each once.";
            }

            if (server.Env is { } env && env.Any(name => name is null || !EnvPattern().IsMatch(name)))
            {
                return $"MCP server '{server.Name}' names environment variables like API_TOKEN; the catalog holds names only, never values.";
            }
        }

        if (Duplicate(servers.Select(s => s.Name)) is { } serverTwice)
        {
            return $"MCP server '{serverTwice}' is listed twice.";
        }

        if (entry.Plugin is { } plugin && string.IsNullOrWhiteSpace(plugin.Source))
        {
            return "plugin.source is required when the agent ships as a plugin.";
        }

        if (entry.Tags is { } tags && tags.Any(string.IsNullOrWhiteSpace))
        {
            return "tags cannot hold empty names.";
        }

        return null;
    }

    [GeneratedRegex("^[A-Z_][A-Z0-9_]*$")]
    private static partial Regex EnvPattern();

    private static bool IsValidName(string? name) => !string.IsNullOrWhiteSpace(name) && name.Length <= 64 && IdPattern().IsMatch(name);

    private static bool IsHttpUrl(string source) =>
        Uri.TryCreate(source, UriKind.Absolute, out var url) && (url.Scheme == Uri.UriSchemeHttps || url.Scheme == Uri.UriSchemeHttp);

    private static string? Duplicate(IEnumerable<string> names) =>
        names.GroupBy(n => n, StringComparer.Ordinal).FirstOrDefault(g => g.Count() > 1)?.Key;

    /// <summary>The text the catalog stores for an entry, and the text its draft hash covers.</summary>
    public static string Canonical(CatalogEntry entry) => JsonSerializer.Serialize(entry, CanonicalOptions) + "\n";

    public static string DraftHash(string action, CatalogEntry? entry, string entryId)
    {
        var text = $"{action}:{entryId}:{(entry is null ? string.Empty : Canonical(entry))}";
        return $"sha256:{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)))}";
    }

    public static CatalogEntry? Parse(string text) => JsonSerializer.Deserialize<CatalogEntry>(text, CanonicalOptions);
}
