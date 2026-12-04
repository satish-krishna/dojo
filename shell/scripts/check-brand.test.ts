/**
 * check:brand. Every bundle under deployments/ must be one the shell will accept: both files valid against the schemas
 * the shell loads them with, every asset it names present, and both themes clearing the same WCAG AA floors as the
 * fallback in src/styles.css. The contrast arithmetic is the template's own check (harness/gate/check-contrast.mjs), run
 * over the exact stylesheet the shell would inject, so a brand cannot ship a pair the shell's own tokens could not.
 */
// The schema checks named icons against the shell icon set, whose module also registers it with Angular, so the
// compiler is loaded for the partially compiled Angular packages that come with it.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brandCss } from '../src/app/brand/brand-css';
import { brandSchema, moduleListSchema, validateDeploymentCrossFile } from '../src/app/brand/brand.schema';

const ROOT = join(__dirname, '..');
const DEPLOYMENTS = join(ROOT, 'deployments');
const bundles = readdirSync(DEPLOYMENTS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function issues(result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }): string[] {
  return result.success ? [] : (result.error?.issues ?? []).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
}

describe('check:brand', () => {
  it('finds the default bundle', () => {
    expect(bundles).toContain('dojo');
  });

  describe.each(bundles)('deployments/%s', (name) => {
    const folder = join(DEPLOYMENTS, name);

    it('has a valid brand.json', () => {
      expect(issues(brandSchema.safeParse(readJson(join(folder, 'brand.json'))))).toEqual([]);
    });

    it('has a valid modules.json', () => {
      expect(issues(moduleListSchema.safeParse(readJson(join(folder, 'modules.json'))))).toEqual([]);
    });

    it('brands every module enabled in modules.json', () => {
      const brand = brandSchema.parse(readJson(join(folder, 'brand.json')));
      const modules = moduleListSchema.parse(readJson(join(folder, 'modules.json')));
      expect(validateDeploymentCrossFile(brand, modules)).toEqual([]);
    });

    it('ships every asset it names', () => {
      const brand = brandSchema.parse(readJson(join(folder, 'brand.json')));
      const named = [brand.assets.logoMark, brand.assets.favicon, brand.typography.stylesheet].filter(
        (asset): asset is string => !!asset,
      );
      expect(named.filter((asset) => !existsSync(join(folder, asset)))).toEqual([]);
    });

    it('clears WCAG AA in both themes', () => {
      const brand = brandSchema.parse(readJson(join(folder, 'brand.json')));
      const stylesheet = join(mkdtempSync(join(tmpdir(), 'brand-')), `${name}.css`);
      writeFileSync(stylesheet, brandCss(brand));
      let output = '';
      let passed = true;
      try {
        output = execFileSync('node', [join(ROOT, 'harness/gate/check-contrast.mjs'), '--stylesheet', stylesheet], {
          encoding: 'utf8',
        });
      } catch (error) {
        passed = false;
        output = String((error as { stdout?: string }).stdout ?? error);
      }
      expect(passed, output).toBe(true);
      expect(output).not.toContain('skipped');
    });
  });
});
