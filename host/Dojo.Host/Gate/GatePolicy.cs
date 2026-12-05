using System.Text.Json;
using System.Text.RegularExpressions;

namespace Dojo.Host.Gate;

/// <summary>One rule of the Gate policy: which proposals it covers (<c>*</c> or absent matches any) and the evidence kinds they need.</summary>
public sealed record GatePolicyRule(string? Module, string? ResourceType, string? Action, IReadOnlyList<string>? RequireEvidence);

/// <summary>The Gate policy file (<c>Host:Gate:PolicyPath</c>), deployment data shaped by <c>host/schemas/gate-policy.schema.json</c>.</summary>
public sealed record GatePolicyDocument(int Version, IReadOnlyList<GatePolicyRule>? Rules);

/// <summary>
/// Which evidence a proposal must carry before the person may approve it. Every rule that matches a proposal's module,
/// resource type and action adds its kinds. The policy comes from the deployment's data, never from code; with no policy
/// file nothing is required. The format leaves room for the multi-user phase to add approvers and quorums to the same rules.
/// </summary>
public sealed partial class GatePolicy
{
    public static readonly GatePolicy Empty = new([]);

    private readonly IReadOnlyList<GatePolicyRule> _rules;

    private GatePolicy(IReadOnlyList<GatePolicyRule> rules) => _rules = rules;

    /// <summary>Reads and checks a policy file. A missing or invalid file stops the host: a policy that silently fails open is worse than none.</summary>
    public static GatePolicy Load(string? path, string contentRoot)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return Empty;
        }

        var fullPath = Path.IsPathRooted(path) ? path : Path.GetFullPath(Path.Combine(contentRoot, path));
        if (!File.Exists(fullPath))
        {
            throw new InvalidOperationException($"Host:Gate:PolicyPath points at '{fullPath}', which does not exist.");
        }

        GatePolicyDocument? document;
        try
        {
            document = JsonSerializer.Deserialize<GatePolicyDocument>(File.ReadAllText(fullPath), JsonOptions);
        }
        catch (JsonException ex)
        {
            throw new InvalidOperationException($"The Gate policy '{fullPath}' is not valid JSON: {ex.Message}", ex);
        }

        return Parse(document, fullPath);
    }

    public static GatePolicy Parse(GatePolicyDocument? document, string source)
    {
        if (document is null || document.Version != 1)
        {
            throw new InvalidOperationException($"The Gate policy '{source}' must have \"version\": 1.");
        }

        var rules = document.Rules ?? [];
        for (var i = 0; i < rules.Count; i++)
        {
            var rule = rules[i];
            if (rule.RequireEvidence is not { Count: > 0 } kinds || kinds.Any(k => !IsSlug(k)))
            {
                throw new InvalidOperationException(
                    $"The Gate policy '{source}' rule {i + 1} needs \"requireEvidence\": a non-empty list of lowercase evidence kinds such as \"test-run\".");
            }
        }

        return new GatePolicy(rules);
    }

    /// <summary>The evidence kinds a proposal needs, in the order the policy names them.</summary>
    public IReadOnlyList<string> Required(GateProposalRequest proposal) =>
        _rules
            .Where(rule => Matches(rule.Module, proposal.ModuleId) && Matches(rule.ResourceType, proposal.ResourceType) && Matches(rule.Action, proposal.Action))
            .SelectMany(rule => rule.RequireEvidence!)
            .Distinct(StringComparer.Ordinal)
            .ToList();

    /// <summary>The required kinds the proposal does not carry.</summary>
    public IReadOnlyList<string> Missing(GateProposalRequest proposal)
    {
        var present = (proposal.Evidence ?? []).Select(e => e.Kind).ToHashSet(StringComparer.Ordinal);
        return Required(proposal).Where(kind => !present.Contains(kind)).ToList();
    }

    /// <summary>Checks the evidence a module sends: lowercase slugs for kinds, a label on each, absolute links, sane sizes.</summary>
    public static string? ValidateEvidence(IReadOnlyList<GateEvidence>? evidence)
    {
        if (evidence is null)
        {
            return null;
        }

        if (evidence.Count > 50)
        {
            return "A proposal carries at most 50 pieces of evidence.";
        }

        foreach (var item in evidence)
        {
            if (item is null || !IsSlug(item.Kind))
            {
                return "Each piece of evidence needs a kind: a lowercase slug such as \"test-run\" or \"review\".";
            }

            if (string.IsNullOrWhiteSpace(item.Label) || item.Label.Length > 200)
            {
                return $"Evidence of kind '{item.Kind}' needs a label of at most 200 characters.";
            }

            if (item.Uri is { } uri && (uri.Length > 2000 || !Uri.TryCreate(uri, UriKind.Absolute, out _)))
            {
                return $"Evidence '{item.Label}' has a link that is not an absolute URI.";
            }

            if (item.Hash is { Length: > 200 } || item.Summary is { Length: > 2000 })
            {
                return $"Evidence '{item.Label}' has a hash or summary that is too long.";
            }
        }

        return null;
    }

    private static bool Matches(string? pattern, string value) =>
        string.IsNullOrWhiteSpace(pattern) || pattern == "*" || string.Equals(pattern, value, StringComparison.Ordinal);

    private static bool IsSlug(string? value) => value is not null && value.Length <= 64 && SlugPattern().IsMatch(value);

    [GeneratedRegex("^[a-z0-9]+(-[a-z0-9]+)*$")]
    private static partial Regex SlugPattern();

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
    };
}
