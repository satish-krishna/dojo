#!/usr/bin/env node
/**
 * Engineer-side Knowledge Base Publisher MCP server (`dojo-knowledge-publisher`).
 * Used by engineers in Claude Code / IDE to validate extracted system context packages,
 * compare against published baselines, assemble local multi-system folders, and submit drafts to Dojo's Gate.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorkspaceDirectory, collectFilesRecursive, diffCapabilities, loadCapabilities, validateKitDir } from './kit-engine.mjs';
import { createMcpRouter, serveMcpStdio } from './mcp-stdio.mjs';

export function createPublisherServer({ baseUrl = process.env.DOJO_BASE_URL ?? 'http://localhost:5000', fetchImpl = fetch } = {}) {
  const api = (path) => `${baseUrl.replace(/\/$/, '')}/api/modules/knowledge${path}`;

  const tools = [
    {
      name: 'list_systems',
      description: 'List systems currently registered in the Knowledge Base along with their latest approved versions.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const res = await fetchImpl(api('/overview'));
        if (!res.ok) throw new Error(`HTTP ${res.status} fetching systems`);
        const data = await res.json();
        return { systems: data.systems ?? [] };
      },
    },
    {
      name: 'get_published_kit',
      description: 'Fetch the latest approved manifest and capabilities for a system so you can generate an accurate diff.',
      inputSchema: {
        type: 'object',
        required: ['systemId'],
        properties: { systemId: { type: 'string' } },
      },
      handler: async ({ systemId }) => {
        const res = await fetchImpl(api(`/systems/${encodeURIComponent(systemId)}`));
        if (!res.ok) throw new Error(`HTTP ${res.status} fetching system ${systemId}`);
        return await res.json();
      },
    },
    {
      name: 'validate_kit',
      description: 'Run deterministic schema, secret/PII, screenshot, and token-budget checks on a repository\'s context folder (intent/<system>/context/<repository>/, read as it is) or a local Knowledge Base kit directory.',
      inputSchema: {
        type: 'object',
        required: ['localDir'],
        properties: { localDir: { type: 'string' } },
      },
      handler: async ({ localDir }) => validateKitDir(localDir),
    },
    {
      name: 'diff_kits',
      description: 'Compute a structured capability and known-gap diff between two context folders or kit directories (for example two checkouts of a repository).',
      inputSchema: {
        type: 'object',
        required: ['oldDir', 'newDir'],
        properties: { oldDir: { type: 'string' }, newDir: { type: 'string' } },
      },
      handler: async ({ oldDir, newDir }) => {
        return diffCapabilities(loadCapabilities(oldDir), loadCapabilities(newDir));
      },
    },
    {
      name: 'build_workspace',
      description: 'Build a portable multi-system Claude workspace folder (CLAUDE.md, skills, auto-synthesized cross-system landscape, offline viewer) for SharePoint/Teams or local sharing.',
      inputSchema: {
        type: 'object',
        required: ['workspaceName', 'outDir', 'systemDirs'],
        properties: {
          workspaceName: { type: 'string' },
          outDir: { type: 'string' },
          systemDirs: { type: 'array', items: { type: 'string' } },
          articleFiles: { type: 'array', items: { type: 'string' } },
        },
      },
      handler: async ({ workspaceName, outDir, systemDirs, articleFiles }) =>
        buildWorkspaceDirectory({ workspaceName, outDir, systemDirs, articleFiles }),
    },
    {
      name: 'submit_kit_draft',
      description: 'Validate a repository\'s context folder (or a kit directory) and submit it as it is as a draft to the Knowledge Base API for Gate review.',
      inputSchema: {
        type: 'object',
        required: ['localDir'],
        properties: {
          localDir: { type: 'string' },
          summary: { type: 'string' },
        },
      },
      handler: async ({ localDir, summary }) => {
        const check = validateKitDir(localDir);
        if (!check.valid) {
          throw new Error(`Refusing to submit invalid kit: ${check.errors.join('; ')}`);
        }
        const abs = resolve(localDir);
        const files = {};
        for (const rel of collectFilesRecursive(abs)) {
          files[rel] = readFileSync(join(abs, rel), 'utf8');
        }
        const res = await fetchImpl(api('/drafts'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kind: 'system-version',
            systemId: check.manifest.systemId,
            version: check.manifest.version,
            summary: summary || `Publish ${check.manifest.name} v${check.manifest.version}`,
            files,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} submitting draft: ${await res.text()}`);
        return await res.json();
      },
    },
  ];

  return {
    name: 'dojo-knowledge-publisher',
    version: '1.0.0',
    tools,
    router: createMcpRouter({ name: 'dojo-knowledge-publisher', version: '1.0.0', tools }),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createPublisherServer();
  serveMcpStdio(server);
}
