import * as z from 'zod/mini';
import type { CatalogUpstreamConfig } from './catalog.models';

/**
 * The upstream form: a folder on this machine, or a GitHub repository at a ref, with the catalog's folder inside it
 * and, for a private repository, the name of the environment variable that holds the token. The form asks only for
 * the field each kind needs; the host checks the rest and its refusal is shown as it comes back.
 */
export const catalogUpstreamSchema = z
  .object({
    type: z.enum(['folder', 'github']),
    path: z.string(),
    repository: z.string(),
    ref: z.string(),
    directory: z.string(),
    tokenEnv: z.string(),
  })
  .check(
    z.refine((value) => value.type !== 'folder' || value.path.trim().length > 0, {
      error: 'Enter the folder that holds the upstream catalog.',
      path: ['path'],
    }),
    z.refine(
      (value) => value.type !== 'github' || /^[^/\s]+\/[^/\s]+$/.test(value.repository.trim()),
      { error: 'Enter the repository as owner/name.', path: ['repository'] },
    ),
  );
export type CatalogUpstreamFormModel = z.infer<typeof catalogUpstreamSchema>;

export function toUpstreamForm(config: CatalogUpstreamConfig | null): CatalogUpstreamFormModel {
  return {
    type: config?.type ?? 'github',
    path: config?.path ?? '',
    repository: config?.repository ?? '',
    ref: config?.ref ?? '',
    directory: config?.directory ?? '',
    tokenEnv: config?.tokenEnv ?? '',
  };
}

/** The config to save: only the fields its kind uses, blanks as null. */
export function fromUpstreamForm(model: CatalogUpstreamFormModel): CatalogUpstreamConfig {
  const value = (text: string) => (text.trim() ? text.trim() : null);
  const github = model.type === 'github';
  return {
    type: model.type,
    path: github ? null : value(model.path),
    repository: github ? value(model.repository) : null,
    ref: github ? value(model.ref) : null,
    directory: value(model.directory),
    tokenEnv: github ? value(model.tokenEnv) : null,
  };
}
