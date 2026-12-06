import * as z from 'zod/mini';
import type { GateEvidence } from '../gate/gate.models';
import type { CatalogAction, CatalogEntry } from './catalog.models';

/**
 * The proposal form: the action, the entry as JSON (admit and update carry the whole entry, retire none), a note for
 * the person deciding, and the evidence, one piece per line as `kind | label | link`. The form checks only what it
 * needs to send a well-formed request; the host is the authority on what a valid entry is and its refusal is shown
 * as it comes back.
 */
export const catalogProposalSchema = z
  .object({
    action: z.enum(['admit', 'update', 'retire']),
    entryJson: z.string(),
    note: z.string().check(z.maxLength(2000, 'Keep the note under 2,000 characters.')),
    evidence: z.string(),
  })
  .check(
    z.refine((value) => value.action === 'retire' || entryProblem(value.entryJson) === null, {
      error: (issue) =>
        entryProblem((issue.input as { entryJson: string }).entryJson) ?? 'Check the entry.',
      path: ['entryJson'],
    }),
    z.refine((value) => value.action !== 'retire' || value.note.trim().length > 0, {
      error: 'Say why the agent is being retired.',
      path: ['note'],
    }),
    z.refine((value) => evidenceProblem(value.evidence) === null, {
      error: (issue) =>
        evidenceProblem((issue.input as { evidence: string }).evidence) ?? 'Check the evidence.',
      path: ['evidence'],
    }),
  );
export type CatalogProposalFormModel = z.infer<typeof catalogProposalSchema>;

/** The request body of `POST /api/catalog/entries/{id}/proposals`, with the id it goes to. */
export interface CatalogProposalRequest {
  readonly entryId: string;
  readonly action: CatalogAction;
  readonly entry: CatalogEntry | null;
  readonly note: string | null;
  readonly evidence: readonly GateEvidence[];
}

const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The entry a fresh admission starts from: a clearly marked placeholder for the proposer to replace. */
export function entryTemplate(): string {
  return toEntryJson({
    schemaVersion: 1,
    id: 'new-agent',
    name: 'New agent',
    version: '0.1.0',
    summary: 'What this agent does, in one sentence.',
    description: null,
    owner: { name: 'Who answers for it', contact: null },
    skills: [{ name: 'skill-name', source: 'repository/path/to/skill', ref: 'v0.1.0', hash: null }],
    mcpServers: [],
    plugin: null,
    tags: [],
  });
}

export function toEntryJson(entry: CatalogEntry): string {
  return JSON.stringify(entry, null, 2);
}

/** Parses the entry text; null when it is not a JSON object. */
export function parseEntry(text: string): CatalogEntry | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as CatalogEntry)
      : null;
  } catch {
    return null;
  }
}

/** Parses the evidence lines (`kind | label | link`); blank lines are skipped. */
export function parseEvidence(text: string): GateEvidence[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [kind = '', label = '', uri = ''] = line.split('|').map((part) => part.trim());
      return { kind, label, uri: uri || null, hash: null, summary: null };
    });
}

function entryProblem(text: string): string | null {
  const entry = parseEntry(text);
  if (!entry) return 'The entry must be a JSON object.';
  if (typeof entry.id !== 'string' || !ID_PATTERN.test(entry.id))
    return 'The entry needs an id in lowercase letters, digits and single hyphens.';
  if (!(entry.skills?.length || entry.mcpServers?.length))
    return 'An agent is made of at least one skill or MCP server.';
  return null;
}

function evidenceProblem(text: string): string | null {
  const bad = parseEvidence(text).find((piece) => !piece.kind || !piece.label);
  return bad
    ? 'Write each piece of evidence as: kind | label | link (the link is optional).'
    : null;
}
