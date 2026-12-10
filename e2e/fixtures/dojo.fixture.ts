import { test as base, expect } from '@playwright/test';
import { DojoApp } from '../pages/dojo-app.ts';
import { DojoHostHandle } from './host-process.ts';
import { WorkspaceSeeder } from './seeder.ts';

export interface DojoFixtures {
  readonly host: DojoHostHandle;
  readonly seeder: WorkspaceSeeder;
  readonly dojo: DojoApp;
  /** Call inside a negative test to allow specific expected console errors or 5xx responses. */
  readonly allowExpectedFailure: (pattern: RegExp) => void;
}

interface DojoInternalFixtures extends DojoFixtures {
  readonly _allowedFailurePatterns: RegExp[];
}

/**
 * Shared Playwright test fixture providing an isolated `Dojo.Host` process, ephemeral `<dataDir>`,
 * `WorkspaceSeeder`, and `DojoApp` Page Object facade per test. Automatically fails any test on
 * uncaught `pageerror`, unexpected `console.error`, or unexpected HTTP 5xx responses.
 */
export const test = base.extend<DojoInternalFixtures>({
  host: async ({}, use, testInfo) => {
    const handle = await DojoHostHandle.start();
    try {
      await use(handle);
    } finally {
      if (testInfo.status !== testInfo.expectedStatus) {
        await testInfo.attach('dojo-host.log', {
          body: handle.logs || '(no host output captured)',
          contentType: 'text/plain',
        });
      }
      await handle.stop();
    }
  },

  seeder: async ({ host }, use) => {
    await use(new WorkspaceSeeder(host));
  },

  _allowedFailurePatterns: [
    async ({}, use) => {
      await use([]);
    },
    { scope: 'test' },
  ],

  allowExpectedFailure: async ({ _allowedFailurePatterns }, use) => {
    await use((pattern: RegExp) => _allowedFailurePatterns.push(pattern));
  },

  dojo: async ({ page, host, _allowedFailurePatterns }, use, testInfo) => {
    const allowedPatterns = _allowedFailurePatterns;
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const serverErrors: string[] = [];

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 500 && res.url().startsWith(host.baseUrl)) {
        serverErrors.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });

    const app = new DojoApp(page, host.baseUrl);
    await use(app);

    if (testInfo.status === testInfo.expectedStatus) {
      const unexpectedPageErrors = pageErrors.filter((e) => !allowedPatterns.some((p) => p.test(e)));
      const unexpectedConsoleErrors = consoleErrors.filter((e) => !allowedPatterns.some((p) => p.test(e)));
      const unexpectedServerErrors = serverErrors.filter((e) => !allowedPatterns.some((p) => p.test(e)));

      expect(unexpectedPageErrors, `Unexpected uncaught page errors: ${unexpectedPageErrors.join('; ')}`).toEqual([]);
      expect(unexpectedConsoleErrors, `Unexpected console.error messages: ${unexpectedConsoleErrors.join('; ')}`).toEqual([]);
      expect(unexpectedServerErrors, `Unexpected HTTP 5xx responses: ${unexpectedServerErrors.join('; ')}`).toEqual([]);
    }
  },
});

export { expect };
