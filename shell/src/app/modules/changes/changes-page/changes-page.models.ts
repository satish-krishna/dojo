import * as z from 'zod/mini';

const repoUrlField = z.string().check(
  z.trim(),
  z.minLength(1, 'Enter a Git repository URL to clone.'),
  z.refine((value: string) => {
    const trimmed = value.trim();
    return (
      /^https:\/\/[^\s/]+(?::\d+)?\/[^\s]+$/i.test(trimmed) ||
      /^ssh:\/\/[^\s/]+(?::\d+)?\/[^\s]+$/i.test(trimmed) ||
      /^file:\/\/\/[^\s]+$/i.test(trimmed) ||
      /^git@[A-Za-z0-9._-]+:[A-Za-z0-9._/-]+$/.test(trimmed)
    );
  }, 'Use an https://, ssh://, or git@host:owner/repo URL (without embedded credentials).'),
);

const optionalSlugField = z.string().check(
  z.refine((value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return true;
    return trimmed.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(trimmed);
  }, 'Use lowercase letters, numbers, and hyphens (for example my-service).'),
);

const optionalBranchField = z.string().check(
  z.refine((value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return true;
    return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(trimmed) && !trimmed.includes('..');
  }, 'Enter a valid Git branch name without "..".'),
);

const optionalEnvVarField = z.string().check(
  z.refine((value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return true;
    return /^[A-Z_][A-Z0-9_]*$/.test(trimmed);
  }, 'Name an environment variable such as GITHUB_TOKEN, never the token value.'),
);

export const cloneRepoSchema = z.object({
  url: repoUrlField,
  name: optionalSlugField,
  branch: optionalBranchField,
  tokenEnv: optionalEnvVarField,
});

export type CloneRepoFormModel = z.infer<typeof cloneRepoSchema>;

export const EMPTY_CLONE_REPO_FORM: CloneRepoFormModel = {
  url: '',
  name: '',
  branch: '',
  tokenEnv: '',
};
