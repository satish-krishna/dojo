using Dojo.Host.Knowledge;
using Xunit;

namespace Dojo.Host.Tests;

/// <summary>A repository's context folder, written by the hoshin context skill, is read as it is.</summary>
public sealed class ContextFolderReaderTests
{
    private static string RepoPath(params string[] segments)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "intent", "dojo", "context")))
        {
            dir = dir.Parent;
        }
        Assert.NotNull(dir);
        return Path.Combine([dir!.FullName, .. segments]);
    }

    private static string WriteFolder(Dictionary<string, string?>? changes = null)
    {
        var files = new Dictionary<string, string?>
        {
            ["overview.md"] = """
                ---
                system: shop
                repository: cart
                source_commit: d3059f248e033c6e618b62c73c7f78a3fa6abbb6
                date: 2026-12-06
                owner: Shop Team
                tags: [shop, cart]
                distribution:
                  type: shared-folder
                  baseLocation: /srv/kb
                ---

                # Context: cart

                ## Purpose

                The shop's cart: customers add products,
                and it works out what they pay.

                ## Contents

                - [Rules](rules.md): the rules.
                """,
            ["rules.md"] = """
                # Rules: cart

                ## Rules the system enforces

                | # | Rule | Provenance | Note |
                |---|---|---|---|
                | C1 | A cart holds at most 7 items. | intent unknown | |
                """,
            ["capabilities.md"] = """
                # Capabilities: cart

                ## Capabilities

                | ID | Capability | Status | Actors | Limits | Related systems | Screenshots |
                |---|---|---|---|---|---|---|
                | cap.add-to-cart | A customer adds a product. | supported | Customer, Agent | 7 items (C1); no gift cards | payments | cart.png |
                """,
            ["data-and-concepts.md"] = """
                # Domain terms: cart

                ## Domain terms

                | Term | Identifier | Meaning |
                |---|---|---|
                | Cart | `Cart ID` | What a customer is about to buy. |
                | Product | | Something the shop sells. |
                """,
            ["integrations.md"] = """
                # Integrations: cart

                ## Integrations

                | System | Direction | Mechanism | Shared identifiers | Purpose |
                |---|---|---|---|---|
                | payments | both | HTTP API | Cart ID | Takes the payment. |
                """,
            ["constraints-and-gaps.md"] = """
                # Constraints and gaps: cart

                ## Known gaps

                | ID | Gap | Workaround |
                |---|---|---|
                | gap.multi-currency | Euros only. | None. |

                ## Known oddities

                None.
                """,
        };
        foreach (var (k, v) in changes ?? new()) files[k] = v;
        var dir = Path.Combine(Path.GetTempPath(), $"dojo-context-{Guid.NewGuid():N}", "cart");
        Directory.CreateDirectory(Path.Combine(dir, "screenshots"));
        File.WriteAllText(Path.Combine(dir, "screenshots", "cart.png"), "png");
        foreach (var (k, v) in files)
        {
            if (v is not null) File.WriteAllText(Path.Combine(dir, k), v);
        }
        return dir;
    }

    [Fact]
    public void ReadsEveryTableAndTheFrontMatter()
    {
        var dir = WriteFolder();
        Assert.True(ContextFolderReader.IsContextFolder(dir));
        var context = ContextFolderReader.Read(dir, out var errors);
        Assert.Empty(errors);
        Assert.NotNull(context);
        Assert.Equal("cart", context!.SystemId);
        Assert.Equal("2026.12.6", context.Version);
        Assert.Equal("Shop Team", context.Owner);
        Assert.Equal("shop", context.Domain);
        Assert.Equal("The shop's cart: customers add products, and it works out what they pay.", context.Summary);
        Assert.Equal(new[] { "shop", "cart" }, context.Tags);
        Assert.Equal("2026-12-06T00:00:00Z", context.GeneratedAt);
        Assert.Equal("shared-folder", context.Distribution?.Type);
        Assert.Equal("/srv/kb", context.Distribution?.BaseLocation);

        var cap = Assert.Single(context.Capabilities);
        Assert.Equal("cap.cart.add-to-cart", cap.Id);
        Assert.Equal("supported", cap.Status);
        Assert.Equal(new[] { "Customer", "Agent" }, cap.Actors);
        Assert.Equal(new[] { "7 items (C1)", "no gift cards" }, cap.Limits);
        Assert.Equal(new[] { "C1: A cart holds at most 7 items." }, cap.Rules);
        Assert.Equal(new[] { "payments" }, cap.RelatedSystems);
        Assert.Equal(new[] { "cart" }, cap.ScreenshotIds);

        var shot = Assert.Single(context.Screenshots);
        Assert.Equal("screenshots/cart.png", shot.File);
        Assert.Equal(new[] { "cap.cart.add-to-cart" }, shot.CapabilityIds);

        var gap = Assert.Single(context.KnownGaps);
        Assert.Equal("gap.cart.multi-currency", gap.Id);
        Assert.Null(gap.Workaround);

        var integration = Assert.Single(context.Integrations);
        Assert.Equal("bidirectional", integration.Direction);
        Assert.Equal(new[] { "Cart ID" }, integration.SharedIdentifiers);

        Assert.Equal(2, context.Concepts.Count);
        Assert.Equal("Cart ID", context.Concepts[0].Identifier);
        Assert.Null(context.Concepts[1].Identifier);

        Assert.DoesNotContain("source_commit", context.MarkdownFiles["overview.md"]);
        Assert.Contains("rules.md", context.MarkdownFiles.Keys);
    }

    [Fact]
    public void AnExplicitVersionWinsOverTheDate()
    {
        var dir = WriteFolder(new() { ["overview.md"] = "---\nsystem: shop\nrepository: cart\nsource_commit: abcdef0\ndate: 2026-12-06\nversion: 2.1.0\n---\n\n# Context: cart\n\n## Purpose\n\nx\n" });
        Assert.Equal("2.1.0", ContextFolderReader.Read(dir, out _)!.Version);
    }

    [Fact]
    public void AMissingFileOrFieldStopsTheRead()
    {
        var dir = WriteFolder(new() { ["rules.md"] = null, ["overview.md"] = "---\nsystem: shop\nrepository: cart\n---\n\n# Context: cart\n" });
        var context = ContextFolderReader.Read(dir, out var errors);
        Assert.Null(context);
        Assert.Contains("Missing required context file: rules.md", errors);
        Assert.Contains("overview.md: front matter lacks source_commit", errors);
        Assert.Contains("overview.md: front matter lacks date", errors);
    }

    [Fact]
    public void AKitFolderIsNotAContextFolder()
    {
        var dir = WriteFolder();
        File.WriteAllText(Path.Combine(dir, "manifest.json"), "{}");
        Assert.False(ContextFolderReader.IsContextFolder(dir));
    }

    [Fact]
    public void ReadsDojosOwnContextFolder()
    {
        var context = ContextFolderReader.Read(RepoPath("intent", "dojo", "context", "dojo"), out var errors);
        Assert.Empty(errors);
        Assert.Equal("dojo", context!.SystemId);
        Assert.Equal("github-release", context.Distribution?.Type);
        Assert.Equal(7, context.Capabilities.Count);
        Assert.All(context.Capabilities, c => Assert.StartsWith("cap.dojo.", c.Id));
        Assert.All(context.Screenshots, s => Assert.True(File.Exists(RepoPath("intent", "dojo", "context", "dojo", s.File)), s.File));
    }
}
