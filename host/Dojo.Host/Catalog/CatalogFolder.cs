namespace Dojo.Host.Catalog;

/// <summary>Where a catalog file says an entry stands.</summary>
public enum CatalogFileState
{
    Admitted,
    Retired,
}

/// <summary>
/// The agent catalog as data: a folder, usually a clone of the deployment's catalog repository, with one JSON file per
/// agent under <c>entries/</c> (admitted) or <c>retired/</c>. The host reads it, and writes it only when the person has
/// approved a change through the Gate. Each write replaces the file whole, so a reader never sees half an entry.
/// </summary>
public sealed class CatalogFolder(string root)
{
    private const string EntriesFolder = "entries";
    private const string RetiredFolder = "retired";

    public string Root { get; } = root;

    public (CatalogEntry Entry, CatalogFileState State)? Read(string entryId)
    {
        if (!CatalogEntryRules.IsValidId(entryId))
        {
            return null;
        }

        foreach (var (folder, state) in new[] { (EntriesFolder, CatalogFileState.Admitted), (RetiredFolder, CatalogFileState.Retired) })
        {
            var path = PathOf(folder, entryId);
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
        foreach (var folder in new[] { EntriesFolder, RetiredFolder })
        {
            var dir = Path.Combine(Root, folder);
            if (!Directory.Exists(dir))
            {
                continue;
            }

            foreach (var file in Directory.EnumerateFiles(dir, "*.json"))
            {
                var id = Path.GetFileNameWithoutExtension(file);
                if (CatalogEntryRules.IsValidId(id))
                {
                    ids.Add(id);
                }
            }
        }

        return [.. ids];
    }

    /// <summary>Applies an approved change. Repeating it is harmless, so a retried effect leaves the same files.</summary>
    public void Apply(string action, string entryId, CatalogEntry? entry)
    {
        if (action == CatalogEntryRules.ActionRetire)
        {
            var admitted = PathOf(EntriesFolder, entryId);
            var retired = PathOf(RetiredFolder, entryId);
            if (File.Exists(admitted))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(retired)!);
                File.Move(admitted, retired, overwrite: true);
            }
            else if (!File.Exists(retired))
            {
                throw new InvalidOperationException($"Agent '{entryId}' is not in the catalog, so it cannot be retired.");
            }

            return;
        }

        var target = PathOf(EntriesFolder, entryId);
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        var temp = target + ".tmp";
        File.WriteAllText(temp, CatalogEntryRules.Canonical(entry ?? throw new InvalidOperationException("The approved change has no entry.")));
        File.Move(temp, target, overwrite: true);

        var stale = PathOf(RetiredFolder, entryId);
        if (File.Exists(stale))
        {
            File.Delete(stale);
        }
    }

    private string PathOf(string folder, string entryId) => Path.Combine(Root, folder, entryId + ".json");
}
