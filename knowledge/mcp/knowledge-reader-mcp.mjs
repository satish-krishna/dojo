#!/usr/bin/env node
/**
 * Consumer-side Knowledge Base Reader MCP server (`dojo-knowledge-reader`).
 * Optional local MCP for Claude Desktop / Claude Code that checks local workspace freshness
 * against the Knowledge Base portal, searches across systems, lists screenshots, and submits intent drafts.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isContextFolder, readContextFolder } from './context-folder.mjs';
import { createMcpRouter, serveMcpStdio } from './mcp-stdio.mjs';

export function createReaderServer({ baseUrl = process.env.DOJO_BASE_URL ?? 'http://localhost:5000', fetchImpl = fetch } = {}) {
  const api = (path) => `${baseUrl.replace(/\/$/, '')}/api/modules/knowledge${path}`;

  const tools = [
    {
      name: 'check_workspace_freshness',
      description: 'Compare a local workspace-manifest.json against the Knowledge Base portal to check if any bundled system has a newer version.',
      inputSchema: {
        type: 'object',
        required: ['workspaceDir'],
        properties: { workspaceDir: { type: 'string' } },
      },
      handler: async ({ workspaceDir }) => {
        const manifestPath = join(resolve(workspaceDir), 'workspace-manifest.json');
        if (!existsSync(manifestPath)) {
          throw new Error(`workspace-manifest.json not found in ${workspaceDir}`);
        }
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        const res = await fetchImpl(api('/freshness'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ systems: manifest.systems ?? [] }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} checking freshness`);
        return await res.json();
      },
    },
    {
      name: 'search_capabilities',
      description: 'Search capabilities, known gaps, concepts, and KB articles across all admitted systems in the Knowledge Base.',
      inputSchema: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          systems: { type: 'array', items: { type: 'string' } },
        },
      },
      handler: async ({ query, systems }) => {
        const qs = new URLSearchParams({ q: query });
        if (Array.isArray(systems) && systems.length) qs.set('systems', systems.join(','));
        const res = await fetchImpl(api(`/search?${qs.toString()}`));
        if (!res.ok) throw new Error(`HTTP ${res.status} searching knowledge base`);
        return await res.json();
      },
    },
    {
      name: 'get_system_section',
      description: 'Retrieve a specific system context detail (capabilities, workflows, gaps, screenshots) from the Knowledge Base.',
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
      name: 'list_screenshots',
      description: 'List captured UI screenshots and captions for a system inside a local workspace folder.',
      inputSchema: {
        type: 'object',
        required: ['workspaceDir', 'systemId'],
        properties: { workspaceDir: { type: 'string' }, systemId: { type: 'string' } },
      },
      handler: async ({ workspaceDir, systemId }) => {
        const systemDir = join(resolve(workspaceDir), 'systems', systemId);
        const manifestPath = join(systemDir, 'manifest.json');
        if (!existsSync(manifestPath) && !isContextFolder(systemDir)) throw new Error(`System manifest or context folder not found at ${systemDir}`);
        const manifest = isContextFolder(systemDir) ? readContextFolder(systemDir).manifest : JSON.parse(readFileSync(manifestPath, 'utf8'));
        return { systemId, version: manifest.version, screenshots: manifest.screenshots ?? [] };
      },
    },
    {
      name: 'submit_intent_draft',
      description: 'Submit a Claude-drafted intent/spec grounded in Knowledge Base system versions as a draft for Gate review.',
      inputSchema: {
        type: 'object',
        required: ['title', 'bodyMarkdown', 'targetSystems'],
        properties: {
          title: { type: 'string' },
          bodyMarkdown: { type: 'string' },
          targetSystems: { type: 'array', items: { type: 'string' } },
        },
      },
      handler: async ({ title, bodyMarkdown, targetSystems }) => {
        const res = await fetchImpl(api('/drafts'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kind: 'intent',
            systemId: targetSystems[0] ?? 'multi-system',
            title,
            summary: `Intent draft targeting ${targetSystems.join(', ')}`,
            bodyMarkdown,
            targetSystems,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} submitting intent draft`);
        return await res.json();
      },
    },
  ];

  return {
    name: 'dojo-knowledge-reader',
    version: '1.0.0',
    tools,
    router: createMcpRouter({ name: 'dojo-knowledge-reader', version: '1.0.0', tools }),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createReaderServer();
  serveMcpStdio(server);
}
