import * as z from 'zod/mini';

export interface KnowledgeScreenshot {
  readonly id: string;
  readonly file: string;
  readonly title: string;
  readonly caption: string;
  readonly capabilityIds: readonly string[];
  /** Optional inline preview URL used only in standalone static fixture fallback. */
  readonly previewDataUrl?: string;
}

export interface KnowledgeCapability {
  readonly id: string;
  readonly name: string;
  readonly domain: string;
  readonly status: 'supported' | 'beta' | 'partial' | 'deprecated' | string;
  readonly summary: string;
  readonly actors: readonly string[];
  readonly rules: readonly string[];
  readonly limits: readonly string[];
  readonly relatedSystems: readonly string[];
  readonly sharedConcepts: readonly string[];
  readonly screenshotIds: readonly string[];
}

export interface KnowledgeKnownGap {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly workaround?: string | null;
  readonly relatedSystems: readonly string[];
}

export interface KnowledgeIntegration {
  readonly targetSystemId: string;
  readonly direction: 'outbound' | 'inbound' | 'bidirectional' | string;
  readonly mechanism: string;
  readonly sharedIdentifiers: readonly string[];
  readonly summary: string;
}

export interface KnowledgeConcept {
  readonly name: string;
  readonly identifier?: string | null;
  readonly definition: string;
}

export type KnowledgeDistributionType =
  | 'shared-folder'
  | 'github-release'
  | 'confluence-attachment'
  | 'sharepoint-link'
  | 'http-index'
  | 'repository';

export interface KnowledgeDistributionConfig {
  readonly type: KnowledgeDistributionType | string;
  readonly baseLocation: string;
  readonly assetName?: string | null;
  readonly pointerAsset?: string | null;
  readonly pageId?: string | null;
  readonly channel?: string | null;
  readonly browseUrl?: string | null;
  readonly authProfileRef?: string | null;
}

export interface KnowledgeUpstreamProbe {
  readonly systemId: string;
  readonly providerType: string;
  readonly status: 'up-to-date' | 'update-available' | 'link-only' | 'auth-required' | 'unreachable' | string;
  readonly localVersion?: string | null;
  readonly upstreamVersion?: string | null;
  readonly upstreamSha256?: string | null;
  readonly publishedAt?: string | null;
  readonly downloadUrl?: string | null;
  readonly browseUrl?: string | null;
  readonly detail: string;
}

export interface KnowledgePullResult {
  readonly systemId: string;
  readonly providerType: string;
  readonly updated: boolean;
  readonly version: string;
  readonly sha256?: string | null;
  readonly detail: string;
}

export interface KnowledgeRegisterSourceRequest {
  readonly systemId: string;
  readonly name: string;
  readonly owner: string;
  readonly domain: string;
  readonly summary: string;
  readonly distribution: KnowledgeDistributionConfig;
  readonly version?: string;
  readonly tags?: readonly string[];
}

export interface LaunchAssistantResult {
  readonly assistantName: string;
  readonly command: string;
  readonly targetDir: string;
  readonly launchedDirectly: boolean;
}

export const DISTRIBUTION_TYPE_OPTIONS: readonly { readonly value: KnowledgeDistributionType; readonly label: string }[] = [
  { value: 'github-release', label: 'GitHub Release' },
  { value: 'confluence-attachment', label: 'Confluence Page Attachment' },
  { value: 'shared-folder', label: 'Shared / Synced Folder' },
  { value: 'sharepoint-link', label: 'SharePoint / Teams Link' },
  { value: 'http-index', label: 'HTTP / Static Index' },
  { value: 'repository', label: 'Git repository' },
];

export interface KnowledgeSystemVersion {
  readonly systemId: string;
  readonly name: string;
  readonly version: string;
  readonly owner: string;
  readonly domain: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly sourceCommit?: string | null;
  readonly generatedAt: string;
  readonly freshnessSlaDays: number;
  readonly sharePointUrl?: string | null;
  readonly sha256: string;
  readonly screenshots: readonly KnowledgeScreenshot[];
  readonly capabilities: readonly KnowledgeCapability[];
  readonly knownGaps: readonly KnowledgeKnownGap[];
  readonly integrations: readonly KnowledgeIntegration[];
  readonly concepts: readonly KnowledgeConcept[];
  readonly markdownFiles: Readonly<Record<string, string>>;
  readonly distribution?: KnowledgeDistributionConfig | null;
}

export interface KnowledgeSystemSummary {
  readonly systemId: string;
  readonly name: string;
  readonly owner: string;
  readonly domain: string;
  readonly summary: string;
  readonly latestVersion: string;
  readonly availableVersions: readonly string[];
  readonly latestSha256: string;
  readonly generatedAt: string;
  readonly freshnessSlaDays: number;
  readonly sharePointUrl?: string | null;
  readonly tags: readonly string[];
  readonly capabilityCount: number;
  readonly gapCount: number;
  readonly screenshotCount: number;
  readonly userDownloadedVersion?: string | null;
  readonly userDownloadedAt?: string | null;
  readonly updateAvailable: boolean;
  readonly distribution?: KnowledgeDistributionConfig | null;
}

export interface KnowledgeArticle {
  readonly articleId: string;
  readonly title: string;
  readonly category: string;
  readonly version: string;
  readonly owner: string;
  readonly summary: string;
  readonly relatedSystems: readonly string[];
  readonly tags: readonly string[];
  readonly bodyMarkdown: string;
  readonly updatedAt: string;
  readonly sha256: string;
}

export interface KnowledgeWorkspace {
  readonly workspaceId: string;
  readonly name: string;
  readonly description: string;
  readonly systemIds: readonly string[];
  readonly articleIds: readonly string[];
  readonly sharePointUrl?: string | null;
  readonly outdatedSystemCount: number;
  readonly updatedAt: string;
}

export interface KnowledgeLandscapeEdge {
  readonly fromSystemId: string;
  readonly fromSystemName: string;
  readonly toSystemId: string;
  readonly toSystemName: string;
  readonly direction: string;
  readonly mechanism: string;
  readonly sharedIdentifiers: readonly string[];
  readonly summary: string;
}

export interface KnowledgeSharedConcept {
  readonly name: string;
  readonly identifier?: string | null;
  readonly systemIds: readonly string[];
  readonly systemNames: readonly string[];
  readonly definitions: readonly string[];
}

export interface KnowledgeLandscape {
  readonly mermaidDiagram: string;
  readonly landscapeMarkdown: string;
  readonly sharedConceptsMarkdown: string;
  readonly edges: readonly KnowledgeLandscapeEdge[];
  readonly sharedConcepts: readonly KnowledgeSharedConcept[];
}

export interface KnowledgeOverviewResponse {
  readonly systems: readonly KnowledgeSystemSummary[];
  readonly workspaces: readonly KnowledgeWorkspace[];
  readonly articles: readonly KnowledgeArticle[];
  readonly landscape: KnowledgeLandscape;
  readonly outdatedSystemsForUser: number;
}

export interface KnowledgeSystemDetailResponse {
  readonly current: KnowledgeSystemVersion;
  readonly availableVersions: readonly string[];
  readonly userDownloadedVersion?: string | null;
  readonly updateAvailable: boolean;
}

export interface KnowledgeCapabilityChange {
  readonly id: string;
  readonly name: string;
  readonly beforeSummary: string;
  readonly afterSummary: string;
  readonly beforeLimits: readonly string[];
  readonly afterLimits: readonly string[];
}

export interface KnowledgeDiffResponse {
  readonly systemId: string;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly addedCapabilities: readonly KnowledgeCapability[];
  readonly changedCapabilities: readonly KnowledgeCapabilityChange[];
  readonly removedCapabilities: readonly KnowledgeCapability[];
  readonly closedGaps: readonly KnowledgeKnownGap[];
  readonly addedGaps: readonly KnowledgeKnownGap[];
  readonly changelogMarkdown: string;
}

export interface KnowledgeLocalSystemRef {
  readonly systemId: string;
  readonly version: string;
  readonly sha256?: string | null;
}

export interface KnowledgeFreshnessRequest {
  readonly systems: readonly KnowledgeLocalSystemRef[];
}

export interface KnowledgeFreshnessItem {
  readonly systemId: string;
  readonly name: string;
  readonly status: 'current' | 'outdated' | 'unknown' | string;
  readonly localVersion: string;
  readonly latestVersion?: string | null;
  readonly latestSha256?: string | null;
  readonly sharePointUrl?: string | null;
  readonly detail: string;
}

export interface KnowledgeFreshnessResponse {
  readonly hasUpdates: boolean;
  readonly outdatedCount: number;
  readonly systems: readonly KnowledgeFreshnessItem[];
}

export interface KnowledgeDraftRequest {
  readonly kind: 'system-register' | 'system-version' | 'kb-article' | 'intent';
  readonly systemId: string;
  readonly name?: string;
  readonly owner?: string;
  readonly domain?: string;
  readonly version?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly sharePointUrl?: string;
  readonly bodyMarkdown?: string;
  readonly targetSystems?: readonly string[];
  readonly tags?: readonly string[];
}

export interface KnowledgeDraftResponse {
  readonly draftRef: string;
  readonly draftHash: string;
  readonly kind: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly action: 'create' | 'update' | 'delete' | 'publish' | 'send';
  readonly title: string;
  readonly summary: string;
  readonly previewMarkdown: string;
}

export interface KnowledgeSearchHit {
  readonly kind: 'capability' | 'gap' | 'concept' | 'article' | string;
  readonly id: string;
  readonly title: string;
  readonly systemId: string;
  readonly systemName: string;
  readonly status?: string | null;
  readonly summary: string;
}

export interface KnowledgeSearchResponse {
  readonly query: string;
  readonly totalHits: number;
  readonly hits: readonly KnowledgeSearchHit[];
}

export const addSystemSchema = z.object({
  systemId: z
    .string()
    .check(
      z.minLength(2, 'Enter a kebab-case system ID (at least 2 characters).'),
      z.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits, and single hyphens only.'),
    ),
  name: z.string().check(z.minLength(2, 'Enter a display name for the system.')),
  owner: z.string().check(z.minLength(2, 'Enter the owning team or lead.')),
  domain: z.string().check(z.minLength(2, 'Enter a business domain.')),
  version: z.string().check(z.regex(/^\d+\.\d+\.\d+$/, 'Use semantic version format such as 1.0.0.')),
  summary: z.string().check(z.minLength(10, 'Summarize what this system does in plain business language.')),
  sharePointUrl: z.string(),
});
export type AddSystemFormModel = z.infer<typeof addSystemSchema>;

export const draftIntentSchema = z.object({
  title: z.string().check(z.minLength(4, 'Enter a clear business title for the intent.')),
  targetSystems: z.string().check(z.minLength(2, 'List one or more system IDs separated by commas.')),
  bodyMarkdown: z
    .string()
    .check(z.minLength(20, 'Provide the business problem, desired outcome, and identified gaps.')),
});
export type DraftIntentFormModel = z.infer<typeof draftIntentSchema>;

export const freshnessManifestSchema = z.object({
  manifestJson: z.string().check(z.minLength(2, 'Paste the contents of your local workspace-manifest.json.')),
});
export type FreshnessManifestFormModel = z.infer<typeof freshnessManifestSchema>;

export const runtimeSourceSchema = z.object({
  systemId: z
    .string()
    .check(
      z.minLength(2, 'Enter a kebab-case system ID (at least 2 characters).'),
      z.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits, and single hyphens only.'),
    ),
  name: z.string().check(z.minLength(2, 'Enter a display name for this Knowledge Base module.')),
  owner: z.string().check(z.minLength(2, 'Enter the owning team or lead.')),
  domain: z.string().check(z.minLength(2, 'Enter a domain label.')),
  summary: z.string(),
  distributionType: z.string().check(z.minLength(2, 'Choose a distribution type.')),
  baseLocation: z.string().check(z.minLength(2, 'Enter a repo URL, Confluence page URL, folder path, or HTTP index URL.')),
  /** The branch a `repository` source follows; empty follows the repository's default branch. */
  channel: z.string(),
  assetName: z.string(),
  pointerAsset: z.string(),
  pageId: z.string(),
  authProfileRef: z.string(),
});
export type RuntimeSourceFormModel = z.infer<typeof runtimeSourceSchema>;
