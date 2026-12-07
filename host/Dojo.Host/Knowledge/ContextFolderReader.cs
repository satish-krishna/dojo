using System.Text.RegularExpressions;

namespace Dojo.Host.Knowledge;

/// <summary>
/// Reads a repository's context folder (<c>intent/&lt;system&gt;/context/&lt;repository&gt;/</c>, written by the hoshin
/// context skill and laid out in hoshin's <c>tools/GRAMMAR.md</c>, section Context) as it is: <c>overview.md</c> with its
/// front matter, and the tables of <c>rules.md</c>, <c>capabilities.md</c>, <c>data-and-concepts.md</c>,
/// <c>integrations.md</c> and <c>constraints-and-gaps.md</c>. Nothing is generated: the Knowledge Base reads the
/// repository's one set of business docs. <c>knowledge/mcp/context-folder.mjs</c> reads it the same way.
/// </summary>
public static partial class ContextFolderReader
{
    /// <summary>The files every context folder holds; <c>workflows.md</c> and <c>screenshots/</c> are optional.</summary>
    public static readonly string[] RequiredFiles =
    [
        "overview.md", "rules.md", "capabilities.md", "data-and-concepts.md", "integrations.md", "constraints-and-gaps.md",
    ];

    /// <summary>The front matter fields <c>overview.md</c> must fill.</summary>
    public static readonly string[] RequiredFields = ["system", "repository", "source_commit", "date"];

    /// <summary>The parts of a context folder the Knowledge Base works with.</summary>
    public sealed record ContextFolder(
        string SystemId,
        string Name,
        string Version,
        string Owner,
        string Domain,
        string Summary,
        IReadOnlyList<string> Tags,
        string SourceCommit,
        string GeneratedAt,
        int FreshnessSlaDays,
        KnowledgeDistributionConfig? Distribution,
        IReadOnlyList<KnowledgeScreenshot> Screenshots,
        IReadOnlyList<KnowledgeCapability> Capabilities,
        IReadOnlyList<KnowledgeKnownGap> KnownGaps,
        IReadOnlyList<KnowledgeIntegration> Integrations,
        IReadOnlyList<KnowledgeConcept> Concepts,
        IReadOnlyDictionary<string, string> MarkdownFiles);

    /// <summary>True when <paramref name="dir"/> is a context folder: it has <c>overview.md</c> and no kit <c>manifest.json</c>.</summary>
    public static bool IsContextFolder(string dir) =>
        File.Exists(Path.Combine(dir, "overview.md")) && !File.Exists(Path.Combine(dir, "manifest.json"));

    /// <summary>
    /// Reads a context folder. Returns null, with the reasons in <paramref name="errors"/>, when a required file or
    /// front matter field is missing.
    /// </summary>
    public static ContextFolder? Read(string dir, out List<string> errors)
    {
        errors = [];
        foreach (var file in RequiredFiles)
        {
            if (!File.Exists(Path.Combine(dir, file))) errors.Add($"Missing required context file: {file}");
        }

        string ReadText(string file)
        {
            var path = Path.Combine(dir, file);
            return File.Exists(path) ? File.ReadAllText(path).Replace("\r\n", "\n").Replace('\r', '\n') : string.Empty;
        }

        var (data, overview) = SplitFrontMatter(ReadText("overview.md"));
        foreach (var field in RequiredFields)
        {
            if (string.IsNullOrWhiteSpace(Scalar(data, field))) errors.Add($"overview.md: front matter lacks {field}");
        }
        if (errors.Count > 0) return null;

        var systemId = Scalar(data, "repository")!;
        var system = Scalar(data, "system")!;
        var date = Scalar(data, "date")!;
        var version = VersionOf(data);
        var domain = Scalar(data, "domain") ?? system;

        var rules = SectionTable(ReadText("rules.md"), "Rules the system enforces")
            .Where(r => r.ContainsKey("#"))
            .GroupBy(r => r["#"])
            .ToDictionary(g => g.Key, g => g.First().GetValueOrDefault("Rule", string.Empty), StringComparer.Ordinal);

        var shotOrder = new List<string>();
        var shotCaps = new Dictionary<string, (string Caption, List<string> CapabilityIds)>(StringComparer.Ordinal);
        var capabilities = new List<KnowledgeCapability>();
        foreach (var row in SectionTable(ReadText("capabilities.md"), "Capabilities"))
        {
            var id = $"cap.{systemId}.{Slug(row.GetValueOrDefault("ID", string.Empty), "cap")}";
            var name = row.GetValueOrDefault("Capability", string.Empty);
            var shots = List(row.GetValueOrDefault("Screenshots"));
            foreach (var shot in shots)
            {
                if (!shotCaps.TryGetValue(shot, out var entry))
                {
                    entry = (name, new List<string>());
                    shotCaps[shot] = entry;
                    shotOrder.Add(shot);
                }
                entry.CapabilityIds.Add(id);
            }
            var cited = RuleRefRegex().Matches(string.Join(' ', row.Values)).Select(m => m.Value).Distinct().Where(rules.ContainsKey);
            capabilities.Add(new KnowledgeCapability(
                id,
                name,
                domain,
                row.GetValueOrDefault("Status", string.Empty),
                name,
                List(row.GetValueOrDefault("Actors")),
                cited.Select(c => $"{c}: {rules[c]}").ToList(),
                List(row.GetValueOrDefault("Limits"), ';'),
                List(row.GetValueOrDefault("Related systems")),
                [],
                shots.Select(Stem).ToList()));
        }

        var gaps = SectionTable(ReadText("constraints-and-gaps.md"), "Known gaps")
            .Select(row => new KnowledgeKnownGap(
                $"gap.{systemId}.{Slug(row.GetValueOrDefault("ID", string.Empty), "gap")}",
                row.GetValueOrDefault("Gap", string.Empty),
                row.GetValueOrDefault("Gap", string.Empty),
                Text(row.GetValueOrDefault("Workaround")),
                []))
            .ToList();

        var integrations = SectionTable(ReadText("integrations.md"), "Integrations")
            .Select(row =>
            {
                var direction = row.GetValueOrDefault("Direction", string.Empty);
                return new KnowledgeIntegration(
                    row.GetValueOrDefault("System", string.Empty),
                    direction == "both" ? "bidirectional" : direction,
                    Text(row.GetValueOrDefault("Mechanism")) ?? "Integration",
                    List(row.GetValueOrDefault("Shared identifiers")),
                    row.GetValueOrDefault("Purpose", string.Empty));
            })
            .ToList();

        var concepts = SectionTable(ReadText("data-and-concepts.md"), "Domain terms")
            .Select(row => new KnowledgeConcept(
                row.GetValueOrDefault("Term", string.Empty),
                Text(row.GetValueOrDefault("Identifier"))?.Trim('`'),
                row.GetValueOrDefault("Meaning", string.Empty)))
            .ToList();

        var screenshots = shotOrder
            .Select(f => new KnowledgeScreenshot(
                Stem(f),
                $"screenshots/{f.Replace("screenshots/", string.Empty, StringComparison.Ordinal)}",
                Stem(f).Replace('-', ' ').Replace('_', ' '),
                shotCaps[f].Caption,
                shotCaps[f].CapabilityIds))
            .ToList();

        var markdown = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var file in Directory.EnumerateFiles(dir, "*.md").Order(StringComparer.Ordinal))
        {
            var name = Path.GetFileName(file);
            markdown[name] = name == "overview.md" ? overview : ReadText(name);
        }

        IReadOnlyList<string> tags = data.TryGetValue("tags", out var t) && t is List<string> list ? list : new List<string> { system };
        var sla = int.TryParse(Scalar(data, "freshness_sla_days"), out var days) ? days : 30;

        return new ContextFolder(
            systemId,
            Scalar(data, "name") ?? systemId,
            version,
            Scalar(data, "owner") ?? system,
            domain,
            FirstParagraph(overview, "Purpose"),
            tags,
            Scalar(data, "source_commit")!,
            DateRegex().IsMatch(date) ? $"{date}T00:00:00Z" : date,
            sla,
            DistributionOf(data),
            screenshots,
            capabilities,
            gaps,
            integrations,
            concepts,
            markdown);
    }

    /// <summary>The folder's version: its <c>version</c> front matter, else its <c>date</c> as <c>YYYY.M.D</c>, which sorts by date.</summary>
    public static string VersionOf(IReadOnlyDictionary<string, object> data)
    {
        var explicitVersion = Scalar(data, "version");
        if (!string.IsNullOrWhiteSpace(explicitVersion)) return explicitVersion;
        var m = DateRegex().Match(Scalar(data, "date") ?? string.Empty);
        return m.Success ? $"{int.Parse(m.Groups[1].Value)}.{int.Parse(m.Groups[2].Value)}.{int.Parse(m.Groups[3].Value)}" : "0.0.0";
    }

    /// <summary>
    /// Splits <c>---</c> front matter from a document. Reads the small YAML subset a context folder uses: <c>key: value</c>,
    /// quoted values, inline lists (<c>[a, b]</c>), and one level of nested maps such as <c>distribution:</c>.
    /// </summary>
    public static (Dictionary<string, object> Data, string Body) SplitFrontMatter(string text)
    {
        var data = new Dictionary<string, object>(StringComparer.Ordinal);
        var m = FrontMatterRegex().Match(text);
        if (!m.Success) return (data, text);
        Dictionary<string, string>? nested = null;
        foreach (var raw in m.Groups[1].Value.Split('\n'))
        {
            if (string.IsNullOrWhiteSpace(raw) || raw.TrimStart().StartsWith('#')) continue;
            var kv = KeyValueRegex().Match(raw);
            if (!kv.Success) continue;
            var key = kv.Groups[1].Value;
            var rest = kv.Groups[2].Value.Trim();
            if (char.IsWhiteSpace(raw[0]) && nested is not null)
            {
                nested[key] = Unquote(rest);
                continue;
            }
            if (rest.Length == 0)
            {
                nested = new Dictionary<string, string>(StringComparer.Ordinal);
                data[key] = nested;
                continue;
            }
            nested = null;
            data[key] = rest.StartsWith('[') && rest.EndsWith(']')
                ? rest[1..^1].Split(',').Select(x => Unquote(x.Trim())).Where(x => x.Length > 0).ToList()
                : Unquote(rest);
        }
        return (data, text[m.Length..]);
    }

    /// <summary>The rows of the first table in the <c>## title</c> section, keyed by header cell; none for <c>None.</c>.</summary>
    public static List<Dictionary<string, string>> SectionTable(string body, string title)
    {
        var lines = SectionLines(body, title);
        for (var i = 0; i + 1 < lines.Count; i++)
        {
            if (!lines[i].TrimStart().StartsWith('|') || !DelimiterRegex().IsMatch(lines[i + 1].Trim())) continue;
            var header = Cells(lines[i]);
            var rows = new List<Dictionary<string, string>>();
            for (var j = i + 2; j < lines.Count && lines[j].TrimStart().StartsWith('|'); j++)
            {
                var cells = Cells(lines[j]);
                var row = new Dictionary<string, string>(StringComparer.Ordinal);
                for (var k = 0; k < header.Count; k++) row[header[k]] = k < cells.Count ? cells[k] : string.Empty;
                rows.Add(row);
            }
            return rows;
        }
        return [];
    }

    private static List<string> SectionLines(string body, string title)
    {
        var heading = new Regex($"^##\\s+{Regex.Escape(title)}\\s*$");
        var fenced = false;
        var inside = false;
        var output = new List<string>();
        foreach (var line in body.Split('\n'))
        {
            if (FenceRegex().IsMatch(line)) fenced = !fenced;
            if (!fenced && TopHeadingRegex().IsMatch(line))
            {
                if (inside) break;
                inside = heading.IsMatch(line);
                continue;
            }
            if (inside) output.Add(fenced ? string.Empty : line);
        }
        return output;
    }

    private static string FirstParagraph(string body, string title)
    {
        var parts = new List<string>();
        foreach (var line in SectionLines(body, title))
        {
            if (string.IsNullOrWhiteSpace(line))
            {
                if (parts.Count > 0) break;
                continue;
            }
            parts.Add(line.Trim());
        }
        return string.Join(' ', parts);
    }

    private static List<string> Cells(string line)
    {
        var inner = line.Trim();
        if (inner.StartsWith('|')) inner = inner[1..];
        if (inner.EndsWith('|') && !inner.EndsWith("\\|", StringComparison.Ordinal)) inner = inner[..^1];
        return PipeRegex().Split(inner).Select(c => c.Trim().Replace("\\|", "|", StringComparison.Ordinal)).ToList();
    }

    private static KnowledgeDistributionConfig? DistributionOf(IReadOnlyDictionary<string, object> data)
    {
        if (!data.TryGetValue("distribution", out var d) || d is not Dictionary<string, string> map) return null;
        var type = map.GetValueOrDefault("type");
        var baseLocation = map.GetValueOrDefault("baseLocation");
        if (string.IsNullOrWhiteSpace(type) || string.IsNullOrWhiteSpace(baseLocation)) return null;
        return new KnowledgeDistributionConfig(
            type,
            baseLocation,
            map.GetValueOrDefault("assetName"),
            map.GetValueOrDefault("pointerAsset"),
            map.GetValueOrDefault("pageId"),
            map.GetValueOrDefault("channel"),
            map.GetValueOrDefault("browseUrl"),
            map.GetValueOrDefault("authProfileRef"));
    }

    private static string? Scalar(IReadOnlyDictionary<string, object> data, string key) =>
        data.TryGetValue(key, out var v) && v is string s && !string.IsNullOrWhiteSpace(s) ? s.Trim() : null;

    private static string Unquote(string v) =>
        v.Length >= 2 && (v[0] == '"' || v[0] == '\'') && v[^1] == v[0] ? v[1..^1] : v;

    private static bool IsEmpty(string? cell) => EmptyRegex().IsMatch((cell ?? string.Empty).Trim());

    private static string? Text(string? cell) => IsEmpty(cell) ? null : cell!.Trim();

    private static List<string> List(string? cell, char separator = ',') =>
        IsEmpty(cell)
            ? []
            : cell!.Split(separator).Select(x => x.Trim().Trim('`')).Where(x => x.Length > 0).ToList();

    private static string Slug(string id, string prefix) =>
        id.StartsWith(prefix + ".", StringComparison.Ordinal) ? id[(prefix.Length + 1)..] : id;

    private static string Stem(string file) =>
        Path.GetFileNameWithoutExtension(file.Replace("screenshots/", string.Empty, StringComparison.Ordinal));

    [GeneratedRegex(@"^---\n([\s\S]*?)\n---\n?")]
    private static partial Regex FrontMatterRegex();

    [GeneratedRegex(@"^\s*([A-Za-z_][\w-]*)\s*:\s*(.*)$")]
    private static partial Regex KeyValueRegex();

    [GeneratedRegex(@"^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$")]
    private static partial Regex DelimiterRegex();

    [GeneratedRegex(@"(?<!\\)\|")]
    private static partial Regex PipeRegex();

    [GeneratedRegex(@"^\s*(```|~~~)")]
    private static partial Regex FenceRegex();

    [GeneratedRegex(@"^#{1,2}\s")]
    private static partial Regex TopHeadingRegex();

    [GeneratedRegex(@"^(?:|-|—|–|none\.?)$", RegexOptions.IgnoreCase)]
    private static partial Regex EmptyRegex();

    [GeneratedRegex(@"\bC\d+\b")]
    private static partial Regex RuleRefRegex();

    [GeneratedRegex(@"^(\d{4})-(\d{2})-(\d{2})$")]
    private static partial Regex DateRegex();
}
