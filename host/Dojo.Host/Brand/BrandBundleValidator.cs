using System.Text.Json;
using System.Text.RegularExpressions;

namespace Dojo.Host.Brand;

public sealed record ValidatedDeployment(
    string FolderPath,
    string ProductName,
    string ShortName,
    string GateTerm,
    string RunTerm,
    string ApproverTerm,
    string FlavorTerm,
    IReadOnlyList<string> EnabledModules,
    IReadOnlyDictionary<string, string> Remotes);

public sealed record BundleValidationResult(ValidatedDeployment? Deployment, IReadOnlyList<string> Issues)
{
    public bool IsValid => Deployment is not null && Issues.Count == 0;
}

/// <summary>
/// Validates a deployment's brand.json and modules.json at startup against the same contract as the Angular shell's
/// `brand.schema.ts` and `check-contrast.mjs`: schema completeness, asset presence, cross-file module brand coverage,
/// and WCAG AA contrast ratios (4.5:1 text pairs, 3.0:1 focus rings) in both light and dark themes.
/// </summary>
public static partial class BrandBundleValidator
{
    public static readonly string[] ColorTokens =
    [
        "background", "foreground",
        "card", "card-foreground",
        "popover", "popover-foreground",
        "primary", "primary-foreground",
        "secondary", "secondary-foreground",
        "muted", "muted-foreground",
        "accent", "accent-foreground",
        "destructive", "destructive-foreground",
        "border", "input", "ring",
        "success", "success-foreground",
        "warning", "warning-foreground",
        "info", "info-foreground",
        "sidebar", "sidebar-foreground",
        "sidebar-primary", "sidebar-primary-foreground",
        "sidebar-accent", "sidebar-accent-foreground",
        "sidebar-muted", "sidebar-muted-foreground",
        "sidebar-border", "sidebar-ring",
    ];

    private static readonly (string Foreground, string Background)[] TextPairs =
    [
        ("primary-foreground", "primary"),
        ("secondary-foreground", "secondary"),
        ("destructive-foreground", "destructive"),
        ("accent-foreground", "accent"),
        ("muted-foreground", "muted"),
        ("card-foreground", "card"),
        ("popover-foreground", "popover"),
        ("foreground", "background"),
        ("sidebar-foreground", "sidebar"),
        ("sidebar-primary-foreground", "sidebar-primary"),
        ("sidebar-accent-foreground", "sidebar-accent"),
    ];

    private static readonly (string Ring, string Surface)[] UiPairs =
    [
        ("ring", "background"),
        ("ring", "card"),
        ("sidebar-ring", "sidebar"),
    ];

    private static readonly HashSet<string> AllowedGroups = ["daily", "setup"];

    public static BundleValidationResult ValidateFolder(string folderPath)
    {
        var issues = new List<string>();
        var fullFolder = Path.GetFullPath(folderPath);
        var brandFile = Path.Combine(fullFolder, "brand.json");
        var modulesFile = Path.Combine(fullFolder, "modules.json");

        if (!File.Exists(brandFile))
            issues.Add($"brand.json not found in {fullFolder}");
        if (!File.Exists(modulesFile))
            issues.Add($"modules.json not found in {fullFolder}");

        if (issues.Count > 0)
            return new BundleValidationResult(null, issues);

        JsonDocument brandDoc;
        JsonDocument modulesDoc;
        try
        {
            brandDoc = JsonDocument.Parse(File.ReadAllText(brandFile));
        }
        catch (JsonException ex)
        {
            return new BundleValidationResult(null, [$"brand.json is not valid JSON: {ex.Message}"]);
        }

        try
        {
            modulesDoc = JsonDocument.Parse(File.ReadAllText(modulesFile));
        }
        catch (JsonException ex)
        {
            brandDoc.Dispose();
            return new BundleValidationResult(null, [$"modules.json is not valid JSON: {ex.Message}"]);
        }

        using (brandDoc)
        using (modulesDoc)
        {
            var brandRoot = brandDoc.RootElement;
            var modulesRoot = modulesDoc.RootElement;

            var productName = ReadRequiredWord(brandRoot, "product", "name", issues);
            var shortName = ReadRequiredWord(brandRoot, "product", "shortName", issues);
            _ = ReadRequiredWord(brandRoot, "product", "tagline", issues);

            ValidateAsset(brandRoot, fullFolder, "assets", "logoMark", required: true, issues);
            ValidateAsset(brandRoot, fullFolder, "assets", "favicon", required: true, issues);
            _ = ReadRequiredWord(brandRoot, "typography", "sans", issues);
            _ = ReadRequiredWord(brandRoot, "typography", "mono", issues);
            ValidateAsset(brandRoot, fullFolder, "typography", "stylesheet", required: false, issues);

            var radius = ReadRequiredWord(brandRoot, "shape", "radius", issues);
            if (!string.IsNullOrEmpty(radius) && !RadiusRegex().IsMatch(radius))
                issues.Add("brand.json: shape.radius must be a length in rem or px");

            ValidateTheme(brandRoot, "light", issues);
            ValidateTheme(brandRoot, "dark", issues);

            if (!brandRoot.TryGetProperty("defaultTheme", out var dt) ||
                dt.ValueKind != JsonValueKind.String ||
                dt.GetString() is not ("light" or "dark"))
            {
                issues.Add("brand.json: defaultTheme must be 'light' or 'dark'");
            }

            var gateTerm = ReadRequiredWord(brandRoot, "terms", "gate", issues);
            var runTerm = ReadRequiredWord(brandRoot, "terms", "run", issues);
            var approverTerm = ReadRequiredWord(brandRoot, "terms", "approver", issues);
            var flavorTerm = ReadRequiredWord(brandRoot, "terms", "flavor", issues);

            var brandedModules = ValidateBrandedModules(brandRoot, issues);
            var (enabledModules, remotes) = ValidateModuleList(modulesRoot, issues);

            foreach (var id in enabledModules)
            {
                if (!brandedModules.Contains(id))
                    issues.Add($"brand.json: modules.{id} is enabled in modules.json but missing from brand.json");
            }

            if (issues.Count > 0)
                return new BundleValidationResult(null, issues);

            return new BundleValidationResult(
                new ValidatedDeployment(
                    fullFolder,
                    productName,
                    shortName,
                    gateTerm,
                    runTerm,
                    approverTerm,
                    flavorTerm,
                    enabledModules,
                    remotes),
                issues);
        }
    }

    public static double ContrastRatio(string foregroundHex, string backgroundHex)
    {
        var l1 = RelativeLuminance(foregroundHex);
        var l2 = RelativeLuminance(backgroundHex);
        var lighter = Math.Max(l1, l2);
        var darker = Math.Min(l1, l2);
        return (lighter + 0.05) / (darker + 0.05);
    }

    private static double RelativeLuminance(string hex)
    {
        static double Channel(string h, int offset)
        {
            var value = Convert.ToInt32(h.Substring(offset, 2), 16) / 255.0;
            return value <= 0.03928 ? value / 12.92 : Math.Pow((value + 0.055) / 1.055, 2.4);
        }

        return 0.2126 * Channel(hex, 1) + 0.7152 * Channel(hex, 3) + 0.0722 * Channel(hex, 5);
    }

    private static void ValidateTheme(JsonElement brandRoot, string themeName, List<string> issues)
    {
        if (!brandRoot.TryGetProperty("themes", out var themes) ||
            themes.ValueKind != JsonValueKind.Object ||
            !themes.TryGetProperty(themeName, out var theme) ||
            theme.ValueKind != JsonValueKind.Object)
        {
            issues.Add($"brand.json: themes.{themeName} is missing");
            return;
        }

        var colors = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var token in ColorTokens)
        {
            if (!theme.TryGetProperty(token, out var value) ||
                value.ValueKind != JsonValueKind.String ||
                !HexRegex().IsMatch(value.GetString() ?? string.Empty))
            {
                issues.Add($"brand.json: themes.{themeName}.{token} must be a 6-digit hex color");
                continue;
            }
            colors[token] = value.GetString()!;
        }

        foreach (var (fg, bg) in TextPairs)
        {
            if (colors.TryGetValue(fg, out var fgHex) && colors.TryGetValue(bg, out var bgHex))
            {
                var ratio = ContrastRatio(fgHex, bgHex);
                if (ratio < 4.5)
                    issues.Add($"brand.json: themes.{themeName} contrast {fg} on {bg} is {ratio:F2}:1 (minimum 4.5:1)");
            }
        }

        foreach (var (ring, surface) in UiPairs)
        {
            if (colors.TryGetValue(ring, out var ringHex) && colors.TryGetValue(surface, out var surfaceHex))
            {
                var ratio = ContrastRatio(ringHex, surfaceHex);
                if (ratio < 3.0)
                    issues.Add($"brand.json: themes.{themeName} contrast {ring} on {surface} is {ratio:F2}:1 (minimum 3.0:1)");
            }
        }
    }

    private static HashSet<string> ValidateBrandedModules(JsonElement brandRoot, List<string> issues)
    {
        var result = new HashSet<string>(StringComparer.Ordinal);
        if (!brandRoot.TryGetProperty("modules", out var modules) || modules.ValueKind != JsonValueKind.Object)
        {
            issues.Add("brand.json: modules object is missing");
            return result;
        }

        foreach (var prop in modules.EnumerateObject())
        {
            if (!ModuleSlugRegex().IsMatch(prop.Name))
                issues.Add($"brand.json: modules.{prop.Name} must be lowercase kebab-case");

            if (prop.Value.ValueKind != JsonValueKind.Object)
            {
                issues.Add($"brand.json: modules.{prop.Name} must be an object");
                continue;
            }

            _ = ReadWordFromObject(prop.Value, $"brand.json: modules.{prop.Name}.label", "label", issues);
            _ = ReadWordFromObject(prop.Value, $"brand.json: modules.{prop.Name}.description", "description", issues);
            var icon = ReadWordFromObject(prop.Value, $"brand.json: modules.{prop.Name}.icon", "icon", issues);
            if (!string.IsNullOrEmpty(icon) && !IconRegex().IsMatch(icon))
                issues.Add($"brand.json: modules.{prop.Name}.icon must be seal:<char> or icon:<name>");

            result.Add(prop.Name);
        }

        if (!result.Contains("home"))
            issues.Add("brand.json: modules must define an entry for home");

        return result;
    }

    private static (List<string> Enabled, Dictionary<string, string> Remotes) ValidateModuleList(
        JsonElement modulesRoot,
        List<string> issues)
    {
        var enabled = new List<string>();
        var remotes = new Dictionary<string, string>(StringComparer.Ordinal);

        if (!modulesRoot.TryGetProperty("schemaVersion", out var versionEl) ||
            versionEl.ValueKind != JsonValueKind.Number ||
            versionEl.GetInt32() is not (1 or 2))
        {
            issues.Add("modules.json: schemaVersion must be 1 or 2");
            return (enabled, remotes);
        }

        var schemaVersion = versionEl.GetInt32();

        if (!modulesRoot.TryGetProperty("groups", out var groupsEl) ||
            groupsEl.ValueKind != JsonValueKind.Array ||
            groupsEl.GetArrayLength() == 0)
        {
            issues.Add("modules.json: groups must be a non-empty array");
            return (enabled, remotes);
        }

        var seenGroups = new HashSet<string>(StringComparer.Ordinal);
        var seenModules = new HashSet<string>(StringComparer.Ordinal);

        foreach (var group in groupsEl.EnumerateArray())
        {
            if (!group.TryGetProperty("id", out var idEl) || idEl.ValueKind != JsonValueKind.String)
            {
                issues.Add("modules.json: each group requires an id");
                continue;
            }

            var groupId = idEl.GetString()!;
            if (!AllowedGroups.Contains(groupId))
                issues.Add($"modules.json: unknown group '{groupId}'");
            if (!seenGroups.Add(groupId))
                issues.Add($"modules.json: duplicate group '{groupId}'");

            if (!group.TryGetProperty("modules", out var modsEl) ||
                modsEl.ValueKind != JsonValueKind.Array ||
                modsEl.GetArrayLength() == 0)
            {
                issues.Add($"modules.json: group '{groupId}' must list at least one module");
                continue;
            }

            foreach (var modEl in modsEl.EnumerateArray())
            {
                var id = modEl.ValueKind == JsonValueKind.String ? modEl.GetString()! : string.Empty;
                if (!ModuleSlugRegex().IsMatch(id))
                    issues.Add($"modules.json: invalid module id '{id}'");
                if (!seenModules.Add(id))
                    issues.Add($"modules.json: duplicate module '{id}'");
                enabled.Add(id);
            }
        }

        if (enabled.Count == 0 || enabled[0] != "home")
            issues.Add("modules.json: the first module of the first group must be home");

        if (modulesRoot.TryGetProperty("remotes", out var remotesEl))
        {
            if (remotesEl.ValueKind != JsonValueKind.Object)
            {
                issues.Add("modules.json: remotes must be an object");
            }
            else
            {
                var count = 0;
                foreach (var prop in remotesEl.EnumerateObject())
                {
                    count++;
                    if (prop.Name == "home" || !seenModules.Contains(prop.Name))
                        issues.Add($"modules.json: remotes.{prop.Name} must reference an enabled non-home module");

                    if (prop.Value.ValueKind == JsonValueKind.Object &&
                        prop.Value.TryGetProperty("remoteEntry", out var entryEl) &&
                        entryEl.ValueKind == JsonValueKind.String &&
                        !string.IsNullOrWhiteSpace(entryEl.GetString()))
                    {
                        remotes[prop.Name] = entryEl.GetString()!;
                    }
                    else
                    {
                        issues.Add($"modules.json: remotes.{prop.Name}.remoteEntry is required");
                    }
                }

                if (count > 0 && schemaVersion != 2)
                    issues.Add("modules.json: remotes requires schemaVersion 2");
            }
        }

        return (enabled, remotes);
    }

    private static void ValidateAsset(
        JsonElement root,
        string folderPath,
        string section,
        string field,
        bool required,
        List<string> issues)
    {
        if (!root.TryGetProperty(section, out var obj) || obj.ValueKind != JsonValueKind.Object)
        {
            if (required) issues.Add($"brand.json: {section}.{field} is missing");
            return;
        }

        if (!obj.TryGetProperty(field, out var value))
        {
            if (required) issues.Add($"brand.json: {section}.{field} is missing");
            return;
        }

        var path = value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        if (string.IsNullOrWhiteSpace(path) || path.Split('/').Contains("..") || Path.IsPathRooted(path))
        {
            issues.Add($"brand.json: {section}.{field} must be a relative path inside the bundle folder");
            return;
        }

        var fullAsset = Path.GetFullPath(Path.Combine(folderPath, path));
        if (!fullAsset.StartsWith(folderPath, StringComparison.Ordinal) || !File.Exists(fullAsset))
            issues.Add($"brand.json: asset '{path}' ({section}.{field}) was not found");
    }

    private static string ReadRequiredWord(JsonElement root, string section, string field, List<string> issues)
    {
        if (!root.TryGetProperty(section, out var obj) || obj.ValueKind != JsonValueKind.Object)
        {
            issues.Add($"brand.json: {section}.{field} is missing");
            return string.Empty;
        }
        return ReadWordFromObject(obj, $"brand.json: {section}.{field}", field, issues);
    }

    private static string ReadWordFromObject(JsonElement obj, string label, string field, List<string> issues)
    {
        if (!obj.TryGetProperty(field, out var value) ||
            value.ValueKind != JsonValueKind.String ||
            string.IsNullOrWhiteSpace(value.GetString()))
        {
            issues.Add($"{label} cannot be empty");
            return string.Empty;
        }
        return value.GetString()!.Trim();
    }

    [GeneratedRegex("^#[0-9a-fA-F]{6}$")]
    private static partial Regex HexRegex();

    [GeneratedRegex("^[a-z][a-z0-9-]*$")]
    private static partial Regex ModuleSlugRegex();

    [GeneratedRegex(@"^\d+(\.\d+)?(rem|px)$")]
    private static partial Regex RadiusRegex();

    [GeneratedRegex(@"^(seal:.|icon:[a-z][a-z0-9]*(-[a-z0-9]+)*)$")]
    private static partial Regex IconRegex();
}
