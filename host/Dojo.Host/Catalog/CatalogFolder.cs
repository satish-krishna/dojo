namespace Dojo.Host.Catalog;

/// <summary>Where a catalog file says an entry stands.</summary>
public enum CatalogFileState
{
    Admitted,
    Retired,
}

/// <summary>
/// The agent catalog as data: a folder (<c>&lt;dataDir&gt;/catalog/</c>) with one subfolder per agent:
/// <c>&lt;id&gt;/agent.json</c> for admitted agents and <c>retired/&lt;id&gt;/agent.json</c> for retired ones,
/// alongside any optional local <c>skills/</c> or <c>mcp/</c> files in the agent's folder. The host reads it, and
/// writes it only when the person approves a change through the Gate or pulls from a trusted upstream. Each manifest
/// write replaces <c>agent.json</c> atomically, and retire/re-admit moves the agent's folder intact.
/// </summary>
public sealed class CatalogFolder(string root)
{
    public const string AgentFileName = "agent.json";
    public const string RetiredFolder = "retired";

    private static readonly HashSet<string> ReservedFolders = new(StringComparer.OrdinalIgnoreCase)
    {
        RetiredFolder,
        "entries",
        "evidence",
    };

    public string Root { get; } = root;

    public string AgentDirectory(string entryId) => Path.Combine(Root, entryId);

    public string RetiredDirectory(string entryId) => Path.Combine(Root, RetiredFolder, entryId);

    public string AgentFilePath(string entryId) => Path.Combine(AgentDirectory(entryId), AgentFileName);

    public string RetiredFilePath(string entryId) => Path.Combine(RetiredDirectory(entryId), AgentFileName);

    public (CatalogEntry Entry, CatalogFileState State)? Read(string entryId)
    {
        if (!CatalogEntryRules.IsValidId(entryId) || ReservedFolders.Contains(entryId))
        {
            return null;
        }

        foreach (var (path, state) in new[]
                 {
                     (AgentFilePath(entryId), CatalogFileState.Admitted),
                     (RetiredFilePath(entryId), CatalogFileState.Retired),
                 })
        {
            if (File.Exists(path) && CatalogEntryRules.Parse(File.ReadAllText(path)) is { } entry)
            {
                return (entry, state);
            }
        }

        return null;
    }

    public IReadOnlyList<string> Ids()
    {
        var ids = new SortedSet<string>(StringComparer.Ordinal);
        if (Directory.Exists(Root))
        {
            foreach (var dir in Directory.EnumerateDirectories(Root))
            {
                var id = Path.GetFileName(dir);
                if (!ReservedFolders.Contains(id)
                    && CatalogEntryRules.IsValidId(id)
                    && File.Exists(Path.Combine(dir, AgentFileName)))
                {
                    ids.Add(id);
                }
            }
        }

        var retiredDir = Path.Combine(Root, RetiredFolder);
        if (Directory.Exists(retiredDir))
        {
            foreach (var dir in Directory.EnumerateDirectories(retiredDir))
            {
                var id = Path.GetFileName(dir);
                if (!ReservedFolders.Contains(id)
                    && CatalogEntryRules.IsValidId(id)
                    && File.Exists(Path.Combine(dir, AgentFileName)))
                {
                    ids.Add(id);
                }
            }
        }

        return [.. ids];
    }

    /// <summary>Applies an approved change. Repeating it is harmless, so a retried effect leaves the same folders.</summary>
    public void Apply(string action, string entryId, CatalogEntry? entry)
    {
        if (ReservedFolders.Contains(entryId))
        {
            throw new InvalidOperationException($"Agent id '{entryId}' is reserved.");
        }

        if (action == CatalogEntryRules.ActionRetire)
        {
            var admittedDir = AgentDirectory(entryId);
            var retiredDir = RetiredDirectory(entryId);
            if (File.Exists(AgentFilePath(entryId)))
            {
                Directory.CreateDirectory(Path.Combine(Root, RetiredFolder));
                if (Directory.Exists(retiredDir))
                {
                    Directory.Delete(retiredDir, recursive: true);
                }

                Directory.Move(admittedDir, retiredDir);
            }
            else if (!File.Exists(RetiredFilePath(entryId)))
            {
                throw new InvalidOperationException($"Agent '{entryId}' is not in the catalog, so it cannot be retired.");
            }

            return;
        }

        var targetDir = AgentDirectory(entryId);
        var staleRetiredDir = RetiredDirectory(entryId);
        if (!Directory.Exists(targetDir) && Directory.Exists(staleRetiredDir))
        {
            Directory.CreateDirectory(Root);
            Directory.Move(staleRetiredDir, targetDir);
        }

        Directory.CreateDirectory(targetDir);
        var target = AgentFilePath(entryId);
        var temp = target + ".tmp";
        File.WriteAllText(temp, CatalogEntryRules.Canonical(entry ?? throw new InvalidOperationException("The approved change has no entry.")));
        File.Move(temp, target, overwrite: true);

        if (Directory.Exists(staleRetiredDir))
        {
            Directory.Delete(staleRetiredDir, recursive: true);
        }
    }
}
