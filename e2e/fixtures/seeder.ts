import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DojoHostHandle } from './host-process.ts';

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'pipe' });
}

export interface FictionalAgentInput {
  readonly id: string;
  readonly name: string;
  readonly version?: string;
  readonly summary?: string;
  readonly owner?: string;
}

/**
 * Builds a valid, clearly marked fictional agent catalog JSON payload.
 */
export function buildFictionalAgentJson(input: FictionalAgentInput): string {
  const entry = {
    schemaVersion: 1,
    id: input.id,
    name: input.name,
    version: input.version ?? '1.0.0',
    summary: input.summary ?? `Clearly marked fictional E2E agent (${input.id}).`,
    description: null,
    owner: {
      name: input.owner ?? 'Sample Platform Team (sample)',
      contact: null,
    },
    skills: [
      {
        name: 'triage-checklist',
        source: 'sample-repo/skills/triage-checklist',
        ref: 'v1.0.0',
        hash: 'sha256:sample-triage-checklist',
      },
    ],
    mcpServers: [
      {
        name: 'sample-tickets',
        transport: 'stdio',
        source: 'sample-repo/mcp/sample-tickets',
        ref: 'v1.0.0',
        hash: 'sha256:sample-tickets',
        tools: ['list_tickets', 'read_ticket'],
        env: ['SAMPLE_TICKETS_TOKEN'],
      },
    ],
    plugin: null,
    tags: ['sample', 'e2e'],
  };
  return JSON.stringify(entry, null, 2);
}

/**
 * Seeds clearly fictional local Git repositories, catalog folders, and KB sources inside the
 * host's ephemeral temp directory so every E2E test runs offline and deterministically.
 */
export class WorkspaceSeeder {
  constructor(private readonly host: DojoHostHandle) {}

  /**
   * Creates a fictional Git repository outside `<dataDir>` and returns its `file://` URL + path,
   * ready to be cloned via `/changes` into `<dataDir>/repos/<repoId>/`.
   */
  createGitRepo(name: string, options: { branch?: string; remoteDisplayUrl?: string } = {}): {
    readonly dir: string;
    readonly fileUrl: string;
  } {
    const dir = join(this.host.tempRoot, 'upstreams', name);
    const branch = options.branch ?? 'main';
    mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '-b', branch);
    git(dir, 'config', 'user.name', 'Sample Bot');
    git(dir, 'config', 'user.email', 'sample@example.com');
    git(dir, 'config', 'commit.gpgsign', 'false');
    writeFileSync(
      join(dir, 'README.md'),
      `# ${name}\n\nClearly marked fictional Git repository created for Dojo Playwright E2E tests.\n`,
    );
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'init fictional repository');
    return { dir, fileUrl: pathToFileURL(dir).href };
  }

  /**
   * Creates a fictional local folder acting as an upstream Agent Catalog (`<id>/agent.json`)
   * for testing Upstream check & pull flows.
   */
  createCatalogUpstreamFolder(name: string, agents: readonly FictionalAgentInput[]): string {
    const dir = join(this.host.tempRoot, 'catalog-upstreams', name);
    mkdirSync(dir, { recursive: true });
    for (const agent of agents) {
      const agentDir = join(dir, agent.id);
      mkdirSync(agentDir, { recursive: true });
      writeFileSync(join(agentDir, 'agent.json'), buildFictionalAgentJson(agent));
    }
    return dir;
  }

  /**
   * Creates a fictional Git repository carrying a Knowledge Base context folder with Markdown and
   * a Mermaid architecture diagram, ready to be registered as a `repository` KB source.
   */
  createKnowledgeGitRepo(
    systemId: string,
    systemGroup = 'sample',
  ): { readonly dir: string; readonly fileUrl: string } {
    const dir = join(this.host.tempRoot, 'kb-upstreams', systemId);
    const contextDir = join(dir, 'intent', systemGroup, 'context', systemId);
    mkdirSync(contextDir, { recursive: true });
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.name', 'Sample Bot');
    git(dir, 'config', 'user.email', 'sample@example.com');
    git(dir, 'config', 'commit.gpgsign', 'false');

    writeFileSync(
      join(contextDir, 'overview.md'),
      [
        '---',
        `system: ${systemGroup}`,
        `repository: ${systemId}`,
        'source_commit: abc1234',
        'date: 2026-12-09',
        '---',
        '',
        `# ${systemId} Overview`,
        '',
        'Clearly marked fictional Knowledge Base repository for Dojo E2E verification.',
        '',
        '```mermaid',
        'flowchart LR',
        '  Client["Sample Client"] --> API["Fictional Service API"]',
        '  API --> Store["Local SQLite Store"]',
        '```',
        '',
      ].join('\n'),
    );

    writeFileSync(
      join(contextDir, 'rules.md'),
      '# Rules\n\n| Rule | Description |\n| --- | --- |\n| R1 | Fictional sample rule for E2E testing. |\n',
    );
    writeFileSync(
      join(contextDir, 'capabilities.md'),
      '# Capabilities\n\n| ID | Name | Summary |\n| --- | --- | --- |\n| CAP-1 | Sample Payment Capture | Fictional capability for E2E verification. |\n',
    );
    writeFileSync(
      join(contextDir, 'data-and-concepts.md'),
      '# Data & Concepts\n\n| Term | Format | Description |\n| --- | --- | --- |\n| Payment ID | PAY-0001 | Fictional payment identifier. |\n',
    );
    writeFileSync(
      join(contextDir, 'integrations.md'),
      '# Integrations\n\n| Target | Direction | Protocol | Summary |\n| --- | --- | --- | --- |\n| Sample Billing Core | outbound | REST | Fictional integration entry. |\n',
    );
    writeFileSync(
      join(contextDir, 'constraints-and-gaps.md'),
      '# Constraints & Gaps\n\n| ID | Name | Summary |\n| --- | --- | --- |\n| GAP-1 | Sample Multi-Currency | Clearly marked fictional gap. |\n',
    );

    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'init fictional knowledge repository');
    return { dir, fileUrl: pathToFileURL(dir).href };
  }

  /**
   * Directly seeds an admitted agent at `<dataDir>/catalog/<id>/agent.json`.
   */
  seedCatalogAgent(agent: FictionalAgentInput): string {
    const dir = this.host.pathInData('catalog', agent.id);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'agent.json');
    writeFileSync(file, buildFictionalAgentJson(agent));
    return file;
  }
}
