namespace Dojo.Host.Knowledge;

public sealed record KnowledgeScreenshot(
    string Id,
    string File,
    string Title,
    string Caption,
    IReadOnlyList<string> CapabilityIds);

public sealed record KnowledgeCapability(
    string Id,
    string Name,
    string Domain,
    string Status,
    string Summary,
    IReadOnlyList<string> Actors,
    IReadOnlyList<string> Rules,
    IReadOnlyList<string> Limits,
    IReadOnlyList<string> RelatedSystems,
    IReadOnlyList<string> SharedConcepts,
    IReadOnlyList<string> ScreenshotIds);

public sealed record KnowledgeKnownGap(
    string Id,
    string Name,
    string Summary,
    string? Workaround,
    IReadOnlyList<string> RelatedSystems);

public sealed record KnowledgeIntegration(
    string TargetSystemId,
    string Direction,
    string Mechanism,
    IReadOnlyList<string> SharedIdentifiers,
    string Summary);

public sealed record KnowledgeConcept(
    string Name,
    string? Identifier,
    string Definition);

public sealed record KnowledgeDistributionConfig(
    string Type,
    string BaseLocation,
    string? AssetName = null,
    string? PointerAsset = null,
    string? PageId = null,
    string? Channel = null,
    string? BrowseUrl = null,
    string? AuthProfileRef = null);

public sealed record KnowledgeUpstreamProbe(
    string SystemId,
    string ProviderType,
    string Status,
    string? LocalVersion,
    string? UpstreamVersion,
    string? UpstreamSha256,
    string? PublishedAt,
    string? DownloadUrl,
    string? BrowseUrl,
    string Detail);

public sealed record KnowledgePullResult(
    string SystemId,
    string ProviderType,
    bool Updated,
    string Version,
    string? Sha256,
    string Detail);

public sealed record KnowledgeRegisterSourceRequest(
    string SystemId,
    string Name,
    string Owner,
    string Domain,
    string Summary,
    KnowledgeDistributionConfig Distribution,
    string? Version = null,
    IReadOnlyList<string>? Tags = null);

public sealed record KnowledgeSystemVersion(
    string SystemId,
    string Name,
    string Version,
    string Owner,
    string Domain,
    string Summary,
    IReadOnlyList<string> Tags,
    string? SourceCommit,
    string GeneratedAt,
    int FreshnessSlaDays,
    string? SharePointUrl,
    string Sha256,
    IReadOnlyList<KnowledgeScreenshot> Screenshots,
    IReadOnlyList<KnowledgeCapability> Capabilities,
    IReadOnlyList<KnowledgeKnownGap> KnownGaps,
    IReadOnlyList<KnowledgeIntegration> Integrations,
    IReadOnlyList<KnowledgeConcept> Concepts,
    IReadOnlyDictionary<string, string> MarkdownFiles,
    IReadOnlyDictionary<string, byte[]> BinaryAssets,
    KnowledgeDistributionConfig? Distribution = null);

public sealed record KnowledgeSystemSummary(
    string SystemId,
    string Name,
    string Owner,
    string Domain,
    string Summary,
    string LatestVersion,
    IReadOnlyList<string> AvailableVersions,
    string LatestSha256,
    string GeneratedAt,
    int FreshnessSlaDays,
    string? SharePointUrl,
    IReadOnlyList<string> Tags,
    int CapabilityCount,
    int GapCount,
    int ScreenshotCount,
    string? UserDownloadedVersion,
    string? UserDownloadedAt,
    bool UpdateAvailable,
    KnowledgeDistributionConfig? Distribution = null);

public sealed record KnowledgeArticle(
    string ArticleId,
    string Title,
    string Category,
    string Version,
    string Owner,
    string Summary,
    IReadOnlyList<string> RelatedSystems,
    IReadOnlyList<string> Tags,
    string BodyMarkdown,
    string UpdatedAt,
    string Sha256);

public sealed record KnowledgeWorkspace(
    string WorkspaceId,
    string Name,
    string Description,
    IReadOnlyList<string> SystemIds,
    IReadOnlyList<string> ArticleIds,
    string? SharePointUrl,
    int OutdatedSystemCount,
    string UpdatedAt);

public sealed record KnowledgeLandscapeEdge(
    string FromSystemId,
    string FromSystemName,
    string ToSystemId,
    string ToSystemName,
    string Direction,
    string Mechanism,
    IReadOnlyList<string> SharedIdentifiers,
    string Summary);

public sealed record KnowledgeSharedConcept(
    string Name,
    string? Identifier,
    IReadOnlyList<string> SystemIds,
    IReadOnlyList<string> SystemNames,
    IReadOnlyList<string> Definitions);

public sealed record KnowledgeLandscape(
    string MermaidDiagram,
    string LandscapeMarkdown,
    string SharedConceptsMarkdown,
    IReadOnlyList<KnowledgeLandscapeEdge> Edges,
    IReadOnlyList<KnowledgeSharedConcept> SharedConcepts);

public sealed record KnowledgeOverviewResponse(
    IReadOnlyList<KnowledgeSystemSummary> Systems,
    IReadOnlyList<KnowledgeWorkspace> Workspaces,
    IReadOnlyList<KnowledgeArticle> Articles,
    KnowledgeLandscape Landscape,
    int OutdatedSystemsForUser);

public sealed record KnowledgeSystemDetailResponse(
    KnowledgeSystemVersion Current,
    IReadOnlyList<string> AvailableVersions,
    string? UserDownloadedVersion,
    bool UpdateAvailable);

public sealed record KnowledgeCapabilityChange(
    string Id,
    string Name,
    string BeforeSummary,
    string AfterSummary,
    IReadOnlyList<string> BeforeLimits,
    IReadOnlyList<string> AfterLimits);

public sealed record KnowledgeDiffResponse(
    string SystemId,
    string FromVersion,
    string ToVersion,
    IReadOnlyList<KnowledgeCapability> AddedCapabilities,
    IReadOnlyList<KnowledgeCapabilityChange> ChangedCapabilities,
    IReadOnlyList<KnowledgeCapability> RemovedCapabilities,
    IReadOnlyList<KnowledgeKnownGap> ClosedGaps,
    IReadOnlyList<KnowledgeKnownGap> AddedGaps,
    string ChangelogMarkdown);

public sealed record KnowledgeLocalSystemRef(
    string SystemId,
    string Version,
    string? Sha256);

public sealed record KnowledgeFreshnessRequest(
    IReadOnlyList<KnowledgeLocalSystemRef> Systems);

public sealed record KnowledgeFreshnessItem(
    string SystemId,
    string Name,
    string Status,
    string LocalVersion,
    string? LatestVersion,
    string? LatestSha256,
    string? SharePointUrl,
    string Detail);

public sealed record KnowledgeFreshnessResponse(
    bool HasUpdates,
    int OutdatedCount,
    IReadOnlyList<KnowledgeFreshnessItem> Systems);

public sealed record KnowledgeBundleRequest(
    string? WorkspaceName,
    IReadOnlyList<string> SystemIds,
    IReadOnlyList<string>? ArticleIds);

public sealed record KnowledgeWorkspaceCreateRequest(
    string Name,
    string? Description,
    IReadOnlyList<string> SystemIds,
    IReadOnlyList<string>? ArticleIds,
    string? SharePointUrl);

public sealed record KnowledgeDraftRequest(
    string Kind,
    string SystemId,
    string? Name,
    string? Owner,
    string? Domain,
    string? Version,
    string? Title,
    string? Summary,
    string? SharePointUrl,
    string? BodyMarkdown,
    IReadOnlyList<string>? TargetSystems,
    IReadOnlyList<string>? Tags,
    IReadOnlyDictionary<string, string>? Files);

public sealed record KnowledgeDraftValidation(
    bool Valid,
    IReadOnlyList<string> Errors,
    IReadOnlyList<string> Warnings,
    int EstimatedTokens);

public sealed record KnowledgeDraftResponse(
    string DraftRef,
    string DraftHash,
    string Kind,
    string ResourceType,
    string ResourceId,
    string Action,
    string Title,
    string Summary,
    string PreviewMarkdown,
    KnowledgeDraftValidation Validation);

public sealed record KnowledgeSearchHit(
    string Kind,
    string Id,
    string Title,
    string SystemId,
    string SystemName,
    string? Status,
    string Summary);

public sealed record KnowledgeSearchResponse(
    string Query,
    int TotalHits,
    IReadOnlyList<KnowledgeSearchHit> Hits);
