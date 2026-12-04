#!/usr/bin/env node
/**
 * Validates pull request branch naming, pull request title, and commit subjects
 * against Dojo's Conventional Commits 1.0.0 and branch naming rules (CONTRIBUTING.md).
 *
 * Environment variables used in GitHub Actions:
 *   PR_BRANCH   - head branch name (github.head_ref)
 *   PR_TITLE    - pull request title (github.event.pull_request.title)
 *   BASE_SHA    - base commit SHA (github.event.pull_request.base.sha)
 *   HEAD_SHA    - head commit SHA (github.event.pull_request.head.sha)
 */
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const ALLOWED_TYPES = [
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'perf',
  'test',
  'build',
  'ci',
  'chore',
  'revert',
];

const TYPES_PATTERN = ALLOWED_TYPES.join('|');
export const MAX_HEADER_LENGTH = 100;

export const BRANCH_REGEX = new RegExp(`^(${TYPES_PATTERN})\\/[a-z0-9]+(?:-[a-z0-9]+)*$`);
export const EXEMPT_BRANCH_REGEX = /^(dependabot|renovate)\/.+$/;
export const CONVENTIONAL_HEADER_REGEX = new RegExp(
  `^(${TYPES_PATTERN})(\\([a-z0-9]+(?:-[a-z0-9]+)*\\))?!?: [^\\s].*$`,
);
const MERGE_COMMIT_REGEX = /^Merge (branch|pull request|remote-tracking branch|tag) /;
const GIT_REVERT_REGEX = /^Revert ".+"$/;

export function validateBranchName(branch) {
  const errors = [];
  if (!branch || typeof branch !== 'string' || !branch.trim()) {
    errors.push('Branch name is missing.');
    return errors;
  }
  if (EXEMPT_BRANCH_REGEX.test(branch)) {
    return errors;
  }
  if (!BRANCH_REGEX.test(branch)) {
    errors.push(
      `Invalid branch name "${branch}". Expected "<type>/<kebab-case-description>" where <type> is one of: ${ALLOWED_TYPES.join(', ')} (e.g. "feat/event-bus", "fix/42-brand-contrast"). See CONTRIBUTING.md.`,
    );
  }
  return errors;
}

export function validateConventionalHeader(header, label = 'Commit message', { allowGitGenerated = false } = {}) {
  const errors = [];
  if (!header || typeof header !== 'string' || !header.trim()) {
    errors.push(`${label} cannot be empty.`);
    return errors;
  }
  const firstLine = header.split(/\r?\n/, 1)[0];

  if (allowGitGenerated && (MERGE_COMMIT_REGEX.test(firstLine) || GIT_REVERT_REGEX.test(firstLine))) {
    return errors;
  }

  if (!CONVENTIONAL_HEADER_REGEX.test(firstLine)) {
    errors.push(
      `${label} "${firstLine}" does not follow Conventional Commits 1.0.0. Expected "<type>(<optional-scope>): <description>" with <type> in [${ALLOWED_TYPES.join(', ')}] (e.g. "feat(shell): add event bus"). See CONTRIBUTING.md.`,
    );
  }

  if (firstLine.endsWith('.')) {
    errors.push(`${label} "${firstLine}" must not end with a period.`);
  }

  if (firstLine.length > MAX_HEADER_LENGTH) {
    errors.push(
      `${label} "${firstLine}" is ${firstLine.length} characters long (maximum is ${MAX_HEADER_LENGTH}).`,
    );
  }

  return errors;
}

export function validateCommits(commits) {
  const errors = [];
  for (const { sha, subject } of commits) {
    const shortSha = sha.slice(0, 7);
    errors.push(...validateConventionalHeader(subject, `Commit ${shortSha}`, { allowGitGenerated: true }));
  }
  return errors;
}

function readCommits(baseSha, headSha) {
  const output = execFileSync('git', ['log', '--format=%H%x1f%s', `${baseSha}..${headSha}`], {
    encoding: 'utf8',
  }).trim();

  if (!output) return [];
  return output.split('\n').map((line) => {
    const [sha, ...rest] = line.split('\x1f');
    return { sha, subject: rest.join('\x1f') };
  });
}

function main() {
  const branch = process.env.PR_BRANCH ?? '';
  const prTitle = process.env.PR_TITLE ?? '';
  const baseSha = process.env.BASE_SHA ?? '';
  const headSha = process.env.HEAD_SHA ?? '';

  if (EXEMPT_BRANCH_REGEX.test(branch)) {
    console.log(`Automated dependency branch "${branch}" is exempt from convention checks.`);
    return;
  }

  const errors = [];
  errors.push(...validateBranchName(branch));
  errors.push(...validateConventionalHeader(prTitle, 'PR title', { allowGitGenerated: false }));

  if (baseSha && headSha) {
    const commits = readCommits(baseSha, headSha);
    if (commits.length === 0) {
      console.log(`No commits found in range ${baseSha.slice(0, 7)}..${headSha.slice(0, 7)}.`);
    } else {
      console.log(`Checked ${commits.length} commit(s) in range ${baseSha.slice(0, 7)}..${headSha.slice(0, 7)}.`);
      errors.push(...validateCommits(commits));
    }
  }

  if (errors.length > 0) {
    console.error('Convention check failed:\n');
    for (const error of errors) {
      console.error(`- ${error}`);
    }
    process.exit(1);
  }

  console.log(`Branch "${branch}", PR title, and commit messages conform to CONTRIBUTING.md.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
