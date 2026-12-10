import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { DojoHostHandle, REPO_ROOT } from '../fixtures/host-process.ts';
import { WorkspaceSeeder } from '../fixtures/seeder.ts';
import { DojoApp } from '../pages/dojo-app.ts';

const ASSETS_DIR = join(REPO_ROOT, 'docs', 'assets');

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'pipe' });
}

async function main(): Promise<void> {
  mkdirSync(ASSETS_DIR, { recursive: true });
  const host = await DojoHostHandle.start();
  const seeder = new WorkspaceSeeder(host);

  try {
    // Seed a clearly fictional cloned repository under <dataDir>/repos/sample-service for /changes screenshot.
    const upstream = seeder.createGitRepo('sample-service');
    const reposDir = host.pathInData('repos');
    mkdirSync(reposDir, { recursive: true });
    git(reposDir, 'clone', '-q', upstream.dir, join(reposDir, 'sample-service'));
    git(
      join(reposDir, 'sample-service'),
      'remote',
      'set-url',
      'origin',
      'https://github.com/example-org/sample-service.git',
    );

    const browser = await chromium.launch({ headless: true });
    try {
      const darkContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      const darkPage = await darkContext.newPage();
      const dojo = new DojoApp(darkPage, host.baseUrl, 'dojo');

      // 1. Default dark Dojo home
      await dojo.open('dojo');
      await darkPage.waitForTimeout(400);
      await darkPage.screenshot({ path: join(ASSETS_DIR, 'shell-dojo-dark.png'), fullPage: false });

      // 2. Settings with unified Data folder and verified fixed sidebar/header scroll geometry
      await dojo.settings.goto();
      await dojo.settings.fillForm({ dataDir: '/home/alex/dojo-data' });
      await dojo.settings.save();
      await dojo.settings.expectRuntimePathsForDataDir('/home/alex/dojo-data');
      await dojo.chrome.expectFixedChromeScroll({ expectOverflow: true });
      await darkPage.waitForTimeout(300);
      await darkPage.screenshot({ path: join(ASSETS_DIR, 'shell-settings.png'), fullPage: false });

      // 3. Changes (Hoshin SDLC) repository clone & open launcher
      await dojo.changes.goto();
      await dojo.changes.expectClonedRepo('sample-service');
      await darkPage.waitForTimeout(300);
      await darkPage.screenshot({ path: join(ASSETS_DIR, 'changes-clone-dojo-dark.png'), fullPage: false });
      await darkContext.close();

      // 4. Sample Harbor Support Desk light brand home
      const lightContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
      const lightPage = await lightContext.newPage();
      const supportDojo = new DojoApp(lightPage, host.baseUrl, 'support-example');
      await supportDojo.open('support-example');
      await lightPage.waitForTimeout(400);
      await lightPage.screenshot({ path: join(ASSETS_DIR, 'shell-support-light.png'), fullPage: false });
      await lightContext.close();
    } finally {
      await browser.close();
    }
    console.log('Captured Dojo documentation screenshots using DojoApp Page Objects.');
  } finally {
    await host.stop();
  }
}

await main();
