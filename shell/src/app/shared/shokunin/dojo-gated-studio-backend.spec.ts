import { describe, expect, it, vi } from 'vitest';
import type { DojoGateProposal, DojoGatedSavePort } from '@satish-krishna/dojo-shell-contract';
import { DojoGatedSaveQueuedError, DojoGatedStudioBackend } from './dojo-gated-studio-backend';

describe('DojoGatedStudioBackend', () => {
  it('stages a draft and submits a proposal through DOJO_GATED_SAVE instead of publishing directly', async () => {
    const proposals: DojoGateProposal[] = [];
    const gatedSave: DojoGatedSavePort = {
      submit: async (proposal) => {
        proposals.push(proposal);
        return {
          gateItemId: 'gate-77',
          status: 'awaiting_approval',
          submittedAt: '2026-12-05T12:00:00Z',
        };
      },
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          draftRef: 'wf-draft-1',
          draftHash: 'sha256:abc',
          operation: 'publish',
          definitionId: 'order-flow',
          kind: 'Workflow',
          version: null,
          resourceType: 'workflow.definition',
          action: 'publish',
          title: "Publish workflow 'order-flow'",
          summary: "Proposed new version of workflow definition 'order-flow'.",
          preview: { format: 'markdown', content: '```json\n{}\n```' },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    try {
      const backend = new DojoGatedStudioBackend({
        apiOrigin: () => '',
        getAccessToken: async () => undefined,
        gatedSave,
        gateTerm: () => 'Review',
      });

      await expect(
        backend.publishDefinition({ id: 'order-flow', kind: 'Workflow', text: '{"id":"order-flow"}' }),
      ).rejects.toBeInstanceOf(DojoGatedSaveQueuedError);

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/workflows/drafts',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(proposals).toHaveLength(1);
      expect(proposals[0]).toMatchObject({
        moduleId: 'workflows',
        resourceType: 'workflow.definition',
        resourceId: 'order-flow',
        action: 'publish',
        draftRef: 'wf-draft-1',
        draftHash: 'sha256:abc',
      });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('degrades read endpoints gracefully when no backend host is reachable in static preview mode', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    try {
      const backend = new DojoGatedStudioBackend({
        apiOrigin: () => '',
        getAccessToken: async () => undefined,
        gatedSave: { submit: vi.fn() },
        gateTerm: () => 'Gate',
      });

      const defs = await backend.listDefinitions({ type: 'workflow' });
      const entities = await backend.listEntities();
      const caps = await backend.getCapabilities();

      expect(defs).toEqual([]);
      expect(entities).toEqual([]);
      expect(caps.statechart.guardLanguage).toBe('jmespath');
    } finally {
      fetchMock.mockRestore();
    }
  });
});
