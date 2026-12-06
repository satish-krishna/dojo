import * as z from 'zod/mini';
import type { DojoGateAction, DojoGatePreview } from '@satish-krishna/dojo-shell-contract';

/**
 * Where a submission stands (lifecycle version 2, `docs/gate.md`). Approving moves it to `applying` while the change is
 * delivered, then `applied`, or `effect_failed` until the person retries. Declining sends it back (`declined`),
 * rejecting stops it (`rejected`), and the submitter may withdraw it while it waits. `approved` appears only on items
 * filed under the first version.
 */
export type GateItemStatus =
  | 'pending_checks'
  | 'awaiting_approval'
  | 'applying'
  | 'applied'
  | 'effect_failed'
  | 'declined'
  | 'rejected'
  | 'withdrawn'
  | 'approved';

/**
 * The decision a person records: approve, decline (send it back for a new revision), reject (stop it), or reopen a
 * proposal that was sent back or rejected. The host refuses any other value and refuses agent deciders.
 */
export type GateDecision = 'approve' | 'decline' | 'reject' | 'reopen';

/** One piece of evidence behind a proposal. The Gate keeps the reference and its hash, never the artifact. */
export interface GateEvidence {
  readonly kind: string;
  readonly label: string;
  readonly uri: string | null;
  readonly hash: string | null;
  readonly summary: string | null;
}

/** One revision of a proposal, as it was submitted. */
export interface GateRevision {
  readonly revision: number;
  readonly draftRef: string;
  readonly draftHash: string;
  readonly summary: string | null;
  readonly evidence?: readonly GateEvidence[] | null;
  readonly bySubject: string;
  readonly byName: string;
  readonly at: string;
  readonly note: string | null;
}

/** One immutable line of a submission's audit trail, as the host returns it. */
export interface GateAuditEntry {
  readonly auditId: string;
  readonly gateItemId: string;
  readonly event: string;
  readonly actorSubject: string;
  readonly actorName: string;
  readonly timestamp: string;
  readonly detail: string | null;
}

/** The proposal a module submitted through `DOJO_GATED_SAVE`, echoed back by the Gate API. */
export interface GateProposalRecord {
  readonly moduleId: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly action: DojoGateAction;
  readonly title: string;
  readonly summary: string;
  readonly draftRef: string;
  readonly draftHash: string;
  readonly preview: DojoGatePreview;
  readonly contextRefs?: readonly string[] | null;
  readonly workflowId?: string | null;
  readonly idempotencyKey: string;
  readonly evidence?: readonly GateEvidence[] | null;
  /** The engine entity this proposal belongs to, which waits for the decision. */
  readonly parentId?: string | null;
}

/** One Gate item: the proposal, who sent it, where it stands, and its audit trail (`GET /api/gate/submissions`). */
export interface GateItem {
  readonly gateItemId: string;
  readonly proposal: GateProposalRecord;
  readonly submittedBySubject: string;
  readonly submittedByName: string;
  readonly submittedAt: string;
  readonly status: GateItemStatus;
  readonly decidedBySubject: string | null;
  readonly decidedByName: string | null;
  readonly decidedAt: string | null;
  readonly decisionComment: string | null;
  readonly effectDispatched: boolean;
  readonly auditTrail: readonly GateAuditEntry[];
  /** The revision the item is on, and every revision so far. Absent on items from before revisions existed. */
  readonly revision?: number;
  readonly revisions?: readonly GateRevision[];
  readonly decidedRevision?: number | null;
  /** Where the approved change went, when, and why the last attempt failed while the item is `effect_failed`. */
  readonly effectTarget?: string | null;
  readonly effectAt?: string | null;
  readonly effectError?: string | null;
  /** The evidence kinds the Gate policy asks for, and those the current revision still lacks. Approve waits on them. */
  readonly requiredEvidence?: readonly string[];
  readonly missingEvidence?: readonly string[];
}

/** A decision, bound to the revision the person looked at so the host refuses it if the proposal changed meanwhile. */
export interface GateDecideRequest {
  readonly gateItemId: string;
  readonly decision: GateDecision;
  readonly comment: string | null;
  readonly revision?: number | null;
}

/** One row of a `key-value` preview. */
export interface GatePreviewPair {
  readonly key: string;
  readonly value: string;
}

/** One line of a `diff` preview, classified so the template can mark additions and removals. */
export interface GatePreviewDiffLine {
  readonly kind: 'added' | 'removed' | 'hunk' | 'context';
  readonly text: string;
}

/**
 * The decision form. A comment is optional when approving and required for anything else, so the person who sent the
 * proposal always learns why it came back or stopped, and the record says why it was reopened.
 */
export const gateDecisionSchema = z
  .object({
    decision: z.enum(['approve', 'decline', 'reject', 'reopen']),
    comment: z.string().check(z.maxLength(2000, 'Keep the comment under 2,000 characters.')),
  })
  .check(
    z.refine((value) => value.decision === 'approve' || value.comment.trim().length > 0, {
      error: 'Say why, so the sender knows what to change and the record shows the reason.',
      path: ['comment'],
    }),
  );
export type GateDecisionFormModel = z.infer<typeof gateDecisionSchema>;

/** Turns a preview's content into display rows; anything the format does not describe falls back to its JSON text. */
export function previewMarkdown(preview: DojoGatePreview): string {
  return typeof preview.content === 'string'
    ? preview.content
    : JSON.stringify(preview.content, null, 2);
}

export function previewPairs(preview: DojoGatePreview): readonly GatePreviewPair[] {
  const content = preview.content;
  if (Array.isArray(content)) {
    return content
      .filter(
        (row): row is { key: unknown; value: unknown } =>
          typeof row === 'object' && row !== null && 'key' in row,
      )
      .map((row) => ({ key: String(row.key), value: displayValue(row.value) }));
  }
  if (typeof content === 'object' && content !== null) {
    return Object.entries(content as Record<string, unknown>).map(([key, value]) => ({
      key,
      value: displayValue(value),
    }));
  }
  return [{ key: 'value', value: displayValue(content) }];
}

export function previewDiffLines(preview: DojoGatePreview): readonly GatePreviewDiffLine[] {
  const text =
    typeof preview.content === 'string'
      ? preview.content
      : JSON.stringify(preview.content, null, 2);
  return text.split(/\r?\n/).map((line) => ({ kind: diffKind(line), text: line }));
}

function diffKind(line: string): GatePreviewDiffLine['kind'] {
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+') && !line.startsWith('+++')) return 'added';
  if (line.startsWith('-') && !line.startsWith('---')) return 'removed';
  return 'context';
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}
