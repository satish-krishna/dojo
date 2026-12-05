#!/usr/bin/env node
/**
 * Strict-CSP production bundle gate (`npm run check:csp`).
 *
 * Verifies that the production Angular build (`dist/shell/browser`) loads its
 * compiled stylesheets and renders with brand tokens under the exact Content
 * Security Policy configured for Tauri in `desktop/src-tauri/tauri.conf.json`.
 *
 * Catches regressions such as Angular's `inlineCritical` CSS emitting
 * `<link rel="stylesheet" media="print" onload="this.media='all'">`, whose
 * inline `onload` handler is blocked by strict CSP and leaves the desktop
 * WebView completely unstyled.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium } from '../harness/playwright/serve-and-visit.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHELL_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(SHELL_ROOT, '..');
const DIST = join(SHELL_ROOT, 'dist', 'shell', 'browser');
const TAURI_CONF = join(REPO_ROOT, 'desktop', 'src-tauri', 'tauri.conf.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

function hexToRgb(hex) {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgb(${r}, ${g}, ${b})`;
}

function readTauriCsp() {
  const conf = JSON.parse(readFileSync(TAURI_CONF, 'utf8'));
  const csp = conf?.app?.security?.csp;
  if (typeof csp !== 'string' || !csp.trim()) {
    throw new Error(`Expected app.security.csp in ${TAURI_CONF}`);
  }
  return csp.trim();
}

function readExpectedBrandBackground() {
  const brandPath = join(DIST, 'deployment', 'brand.json');
  const brand = JSON.parse(readFileSync(brandPath, 'utf8'));
  const themeKey = brand?.defaultTheme === 'light' ? 'light' : 'dark';
  const bgHex = brand?.themes?.[themeKey]?.background;
  return bgHex ? hexToRgb(bgHex) : null;
}

function checkStaticIndexHtml() {
  const indexPath = join(DIST, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error(`Production build missing at ${indexPath}. Run 'npm run build' first.`);
  }
  const html = readFileSync(indexPath, 'utf8');
  const errors = [];

  if (!/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']styles-[^"']+\.css["']/i.test(html)) {
    errors.push('index.html is missing a production <link rel="stylesheet" href="styles-*.css"> tag.');
  }
  if (/\bmedia=["']print["']/i.test(html)) {
    errors.push('index.html contains a media="print" deferred stylesheet (Angular inlineCritical), which breaks under Tauri strict CSP.');
  }
  if (/\bon(?:load|error|click)\s*=/i.test(html)) {
    errors.push('index.html contains an inline event handler (onload/onerror/onclick), which is blocked by strict CSP.');
  }

  return errors;
}

async function serveWithCsp(dir, csp) {
  const rootNorm = normalize(dir);
  const server = createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
      let filePath = normalize(join(dir, urlPath));
      const rel = relative(rootNorm, filePath);
      if (rel.startsWith('..') || isAbsolute(rel)) {
        res.writeHead(403).end();
        return;
      }
      let s = null;
      try {
        s = await stat(filePath);
      } catch {
        s = null;
      }
      if (s && s.isDirectory()) filePath = join(filePath, 'index.html');
      let body;
      try {
        body = await readFile(filePath);
      } catch {
        filePath = join(dir, 'index.html');
        body = await readFile(filePath);
      }
      const ext = extname(filePath);
      const headers = { 'content-type': MIME[ext] ?? 'application/octet-stream' };
      if (ext === '.html') {
        headers['content-security-policy'] = csp;
      }
      res.writeHead(200, headers);
      res.end(body);
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => server.close(r)),
  };
}

async function main() {
  const staticErrors = checkStaticIndexHtml();
  if (staticErrors.length > 0) {
    for (const err of staticErrors) console.error(`check:csp FAIL: ${err}`);
    process.exit(1);
  }

  const csp = readTauriCsp();
  const expectedBg = readExpectedBrandBackground();
  const server = await serveWithCsp(DIST, csp);
  const browser = await launchChromium();
  const failures = [];

  try {
    const routes = ['', 'knowledge', 'settings', 'workflows'];
    for (const route of routes) {
      const context = await browser.newContext({ viewport: { width: 1360, height: 880 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const cspViolations = [];
      const pageErrors = [];

      await page.addInitScript(() => {
        window.__cspViolations = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          window.__cspViolations.push({
            directive: e.violatedDirective,
            blockedUri: e.blockedURI,
            sample: e.sample,
          });
        });
      });

      page.on('pageerror', (err) => pageErrors.push(String(err?.message ?? err)));
      page.on('console', (msg) => {
        if (msg.type() === 'error' && /Content Security Policy/i.test(msg.text())) {
          cspViolations.push(msg.text());
        }
      });

      try {
        await page.goto(`${server.origin}/${route}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(500);

        const inspection = await page.evaluate(() => {
          const sheets = Array.from(document.styleSheets).map((sheet) => {
            let ruleCount = 0;
            try {
              ruleCount = sheet.cssRules.length;
            } catch {
              ruleCount = -1;
            }
            return {
              href: sheet.href ?? '',
              media: sheet.media?.mediaText ?? '',
              disabled: sheet.disabled,
              ruleCount,
            };
          });
          const bodyBg = getComputedStyle(document.body).backgroundColor;
          const oversizedIcons = Array.from(document.querySelectorAll('header svg, nav svg, aside svg, button svg'))
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { width: Math.round(r.width), height: Math.round(r.height) };
            })
            .filter((r) => r.width > 64 || r.height > 64);

          return {
            sheets,
            bodyBg,
            oversizedIcons,
            domViolations: window.__cspViolations ?? [],
          };
        });

        for (const v of inspection.domViolations) {
          failures.push(`/${route}: CSP violation (${v.directive}) blocked=${v.blockedUri} sample=${v.sample ?? ''}`);
        }
        for (const v of cspViolations) {
          failures.push(`/${route}: ${v}`);
        }
        for (const err of pageErrors) {
          failures.push(`/${route}: pageerror: ${err}`);
        }

        const activeAppSheet = inspection.sheets.find(
          (s) => /styles-[^/]+\.css$/i.test(s.href) && !s.disabled && s.media !== 'print' && s.ruleCount > 50,
        );
        if (!activeAppSheet) {
          failures.push(`/${route}: compiled styles-*.css sheet did not activate under Tauri CSP.`);
        }

        if (expectedBg && inspection.bodyBg !== expectedBg) {
          failures.push(`/${route}: expected body background ${expectedBg} from brand.json, got ${inspection.bodyBg} (CSS likely failed to apply).`);
        }

        if (inspection.oversizedIcons.length > 0) {
          failures.push(
            `/${route}: found ${inspection.oversizedIcons.length} oversized chrome SVG icon(s) (${JSON.stringify(inspection.oversizedIcons[0])}), indicating missing CSS sizing.`,
          );
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  if (failures.length > 0) {
    console.error(`check:csp FAILED with ${failures.length} issue(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }

  console.log(`check:csp passed: production bundle rendered styled with 0 CSP violations under Tauri CSP (${expectedBg ?? 'brand bg'}).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
