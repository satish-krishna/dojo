import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_HEADER_LENGTH,
  validateBranchName,
  validateCommits,
  validateConventionalHeader,
} from './check-conventions.mjs';

describe('validateBranchName', () => {
  it('accepts valid <type>/<kebab-case> branches', () => {
    for (const branch of [
      'feat/in-app-event-bus',
      'fix/42-brand-contrast-fallback',
      'docs/external-module-spec',
      'ci/conventional-commits',
      'chore/update-deps',
      'refactor/open-module-ids',
      'test/brand-schema',
      'perf/lazy-remotes',
      'build/native-federation',
      'style/format-readme',
      'revert/pr-12',
    ]) {
      assert.deepEqual(validateBranchName(branch), [], `expected "${branch}" to be valid`);
    }
  });

  it('exempts automated dependency bot branches', () => {
    assert.deepEqual(validateBranchName('dependabot/npm_and_yarn/shell/vite-6.0.0'), []);
    assert.deepEqual(validateBranchName('renovate/angular-monorepo'), []);
  });

  it('rejects branches missing a valid type, using uppercase, underscores, or nested slashes', () => {
    for (const branch of [
      '',
      'main',
      'my-feature',
      'feature/event-bus',
      'feat/Event-Bus',
      'feat/event_bus',
      'feat/nested/path',
      'feat/-leading-hyphen',
      'feat/trailing-hyphen-',
      'feat/double--hyphen',
    ]) {
      assert.ok(validateBranchName(branch).length > 0, `expected "${branch}" to fail`);
    }
  });
});

describe('validateConventionalHeader', () => {
  it('accepts valid Conventional Commits headers', () => {
    for (const header of [
      'feat: add in-app event bus',
      'feat: Add the white-labelled Dojo shell on jig\'s contract layer (#2)',
      'fix(brand): reject missing module entries in check:brand',
      'refactor(shell-contract)!: open module IDs to validated slugs',
      'docs: add contributing guidelines',
      'ci(pr-conventions): enforce branch naming and commits',
    ]) {
      assert.deepEqual(validateConventionalHeader(header), [], `expected "${header}" to be valid`);
    }
  });

  it('rejects non-conventional headers, trailing periods, invalid scopes, and overlong headers', () => {
    for (const header of [
      '',
      'add event bus',
      'feature: add event bus',
      'feat:add event bus without space',
      'feat(Shell): uppercase scope',
      'feat(shell_ui): underscore scope',
      'feat(shell): trailing period.',
      'feat:   ',
      `feat: ${'a'.repeat(MAX_HEADER_LENGTH)}`,
    ]) {
      assert.ok(validateConventionalHeader(header).length > 0, `expected "${header}" to fail`);
    }
  });

  it('permits git merge and revert commits only when allowGitGenerated is true', () => {
    assert.deepEqual(
      validateConventionalHeader('Merge branch \'main\' into feat/event-bus', 'Commit abc1234', {
        allowGitGenerated: true,
      }),
      [],
    );
    assert.deepEqual(
      validateConventionalHeader('Revert "feat: add event bus"', 'Commit abc1234', { allowGitGenerated: true }),
      [],
    );
    assert.ok(
      validateConventionalHeader('Merge branch \'main\' into feat/event-bus', 'PR title', {
        allowGitGenerated: false,
      }).length > 0,
    );
  });
});

describe('validateCommits', () => {
  it('collects errors across every invalid commit in a PR', () => {
    const errors = validateCommits([
      { sha: '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', subject: 'feat(shell): valid commit' },
      { sha: '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', subject: 'WIP fix stuff' },
      { sha: '3333333ccccccccccccccccccccccccccccccccc', subject: 'Merge branch \'main\' into feat/test' },
      { sha: '4444444ddddddddddddddddddddddddddddddddd', subject: 'fix: trailing period.' },
    ]);
    assert.equal(errors.length, 2);
    assert.match(errors[0], /Commit 2222222/);
    assert.match(errors[1], /Commit 4444444/);
  });
});
