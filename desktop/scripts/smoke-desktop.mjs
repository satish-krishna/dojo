#!/usr/bin/env node
/**
 * End-to-end native desktop smoke test (Linux / Xvfb).
 *
 * Launches the compiled portable `dojo-desktop` binary alongside its bundled
 * `.NET 10` `dojo-host` sidecar under Xvfb + openbox, captures screenshots across
 * Home, Knowledge Base, and Settings, and validates pixel statistics against the
 * active brand bundle's theme tokens so regressions like Tauri CSP blocking CSS
 * or a blank WebView fail CI immediately.
 *
 * Usage:
 *   node scripts/smoke-desktop.mjs [--brand dojo] [--dir dist/portable/dojo-desktop-portable-linux-x64]
 *                                  [--out dist/smoke-screenshots] [--display :79]
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(HERE, '..');

function parseArgs(argv) {
  let brand = 'dojo';
  let portableDir = null;
  let outDir = join(DESKTOP_ROOT, 'dist', 'smoke-screenshots');
  let display = ':79';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--brand' && argv[i + 1]) brand = argv[++i];
    else if (arg === '--dir' && argv[i + 1]) portableDir = resolve(DESKTOP_ROOT, argv[++i]);
    else if (arg === '--out' && argv[i + 1]) outDir = resolve(DESKTOP_ROOT, argv[++i]);
    else if (arg === '--display' && argv[i + 1]) display = argv[++i];
  }

  if (!portableDir) {
    portableDir = join(DESKTOP_ROOT, 'dist', 'portable', `${brand}-desktop-portable-linux-x64`);
  }
  return { brand, portableDir, outDir, display };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseHexColor(hex) {
  const clean = String(hex ?? '').trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function readBrandTheme(portableDir) {
  const brandPath = join(portableDir, 'resources', 'deployment', 'brand.json');
  const brand = JSON.parse(readFileSync(brandPath, 'utf8'));
  const themeKey = brand?.defaultTheme === 'light' ? 'light' : 'dark';
  const theme = brand?.themes?.[themeKey] ?? {};
  return {
    themeKey,
    bg: parseHexColor(theme.background),
    primary: parseHexColor(theme.primary),
  };
}

/**
 * Minimal pure-Node 8-bit RGB/RGBA PNG decoder (for scrot captures).
 */
function decodePng(filePath) {
  const buf = readFileSync(filePath);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(sig)) {
    throw new Error(`Not a valid PNG file: ${filePath}`);
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format in ${filePath} (bitDepth=${bitDepth}, colorType=${colorType})`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const pixels = Buffer.alloc(height * stride);

  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const outRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const recon = raw[rowStart + 1 + x];
      const a = x >= bpp ? pixels[outRow + x - bpp] : 0;
      const b = y > 0 ? pixels[prevRow + x] : 0;
      const c = x >= bpp && y > 0 ? pixels[prevRow + x - bpp] : 0;
      let val = recon;
      if (filter === 1) val = (recon + a) & 0xff;
      else if (filter === 2) val = (recon + b) & 0xff;
      else if (filter === 3) val = (recon + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (recon + paeth(a, b, c)) & 0xff;
      pixels[outRow + x] = val;
    }
  }

  return { width, height, bpp, pixels };
}

function colorDist(r1, g1, b1, r2, g2, b2) {
  return Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2);
}

function analyzeRegion(png, rect, brandBg) {
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(png.width, rect.x + rect.w);
  const y1 = Math.min(png.height, rect.y + rect.h);
  let total = 0;
  let nearWhite = 0;
  let nearBrandBg = 0;
  let nonBgContent = 0;

  // Sample every 2nd pixel for speed (~280k samples per frame).
  for (let y = y0; y < y1; y += 2) {
    const row = y * png.width * png.bpp;
    for (let x = x0; x < x1; x += 2) {
      const idx = row + x * png.bpp;
      const r = png.pixels[idx];
      const g = png.pixels[idx + 1];
      const b = png.pixels[idx + 2];
      total++;
      if (r > 238 && g > 238 && b > 238) nearWhite++;
      if (brandBg) {
        const d = colorDist(r, g, b, brandBg[0], brandBg[1], brandBg[2]);
        if (d <= 60) nearBrandBg++;
        else if (d >= 110) nonBgContent++;
      }
    }
  }

  return {
    total,
    whiteRatio: nearWhite / total,
    brandBgRatio: nearBrandBg / total,
    contentRatio: nonBgContent / total,
  };
}

function diffRatio(pngA, pngB, rect) {
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(pngA.width, pngB.width, rect.x + rect.w);
  const y1 = Math.min(pngA.height, pngB.height, rect.y + rect.h);
  let total = 0;
  let changed = 0;

  for (let y = y0; y < y1; y += 2) {
    const rowA = y * pngA.width * pngA.bpp;
    const rowB = y * pngB.width * pngB.bpp;
    for (let x = x0; x < x1; x += 2) {
      const iA = rowA + x * pngA.bpp;
      const iB = rowB + x * pngB.bpp;
      const d = colorDist(
        pngA.pixels[iA],
        pngA.pixels[iA + 1],
        pngA.pixels[iA + 2],
        pngB.pixels[iB],
        pngB.pixels[iB + 1],
        pngB.pixels[iB + 2],
      );
      total++;
      if (d > 24) changed++;
    }
  }
  return changed / total;
}

function xdo(display, args) {
  return execFileSync('xdotool', args, {
    env: { ...process.env, DISPLAY: display },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function getWindowRect(display, winId) {
  const raw = xdo(display, ['getwindowgeometry', '--shell', winId]);
  const map = {};
  for (const line of raw.split(/\r?\n/)) {
    const [k, v] = line.split('=');
    if (k && v !== undefined) map[k.trim()] = Number(v.trim());
  }
  return { x: map.X ?? 0, y: map.Y ?? 0, w: map.WIDTH ?? 1360, h: map.HEIGHT ?? 880 };
}

async function main() {
  if (process.platform !== 'linux') {
    console.log(`smoke:desktop currently targets Linux Xvfb (current platform: ${process.platform}); skipping.`);
    return;
  }

  const opts = parseArgs(process.argv.slice(2));
  const binary = join(opts.portableDir, 'dojo-desktop');
  if (!existsSync(binary)) {
    throw new Error(`Portable desktop executable not found at ${binary}. Run 'npm run build:portable' first.`);
  }

  const brand = readBrandTheme(opts.portableDir);
  rmSync(opts.outDir, { recursive: true, force: true });
  mkdirSync(opts.outDir, { recursive: true });

  const xdgTmp = mkdtempSync(join(tmpdir(), 'dojo-smoke-xdg-'));
  const runtimeDir = join(xdgTmp, 'runtime');
  mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  const children = [];
  const logs = { xvfb: '', openbox: '', app: '' };
  const spawnBg = (cmd, args, extra = {}, logKey = null) => {
    const child = spawn(cmd, args, { stdio: logKey ? ['ignore', 'pipe', 'pipe'] : 'ignore', ...extra });
    if (logKey) {
      child.stdout?.on('data', (chunk) => {
        logs[logKey] += chunk.toString();
      });
      child.stderr?.on('data', (chunk) => {
        logs[logKey] += chunk.toString();
      });
    }
    children.push(child);
    return child;
  };

  try {
    spawnBg('Xvfb', [opts.display, '-screen', '0', '1440x940x24', '-ac', '+extension', 'GLX', '+render'], {}, 'xvfb');
    await sleep(1500);
    spawnBg('openbox', [], { env: { ...process.env, DISPLAY: opts.display } }, 'openbox');
    await sleep(1000);

    const app = spawnBg(
      binary,
      [],
      {
        cwd: opts.portableDir,
        env: {
          ...process.env,
          DISPLAY: opts.display,
          GDK_BACKEND: 'x11',
          NO_AT_BRIDGE: '1',
          LIBGL_ALWAYS_SOFTWARE: '1',
          XDG_DATA_HOME: join(xdgTmp, 'data'),
          XDG_CONFIG_HOME: join(xdgTmp, 'config'),
          XDG_CACHE_HOME: join(xdgTmp, 'cache'),
          XDG_RUNTIME_DIR: runtimeDir,
          WEBKIT_DISABLE_DMABUF_RENDERER: '1',
          WEBKIT_DISABLE_COMPOSITING_MODE: '1',
          WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1',
        },
      },
      'app',
    );

    let winId = '';
    for (let attempt = 0; attempt < 45; attempt++) {
      if (app.exitCode !== null) {
        console.error('dojo-desktop output:\n' + logs.app);
        throw new Error(`dojo-desktop exited prematurely with code ${app.exitCode}`);
      }
      for (const query of [
        ['search', '--onlyvisible', '--pid', String(app.pid)],
        ['search', '--onlyvisible', '--name', '^Console$'],
      ]) {
        try {
          const found = xdo(opts.display, query);
          if (found) {
            winId = found.split(/\r?\n/)[0].trim();
            break;
          }
        } catch {
          // Window not mapped yet.
        }
      }
      if (winId) break;
      await sleep(1000);
    }

    if (!winId) {
      let visible = '';
      try {
        visible = xdo(opts.display, ['search', '--onlyvisible', '--name', '.*']);
      } catch {
        visible = '(none)';
      }
      console.error('Visible X windows:', visible);
      console.error('Xvfb log:\n' + logs.xvfb);
      console.error('Openbox log:\n' + logs.openbox);
      console.error('dojo-desktop log:\n' + logs.app);
      throw new Error('Timed out waiting for the Dojo desktop window (Console) to appear.');
    }

    // Wait for Angular + .NET 10 sidecar hydration.
    await sleep(6000);
    xdo(opts.display, ['windowfocus', winId]);
    const rect = getWindowRect(opts.display, winId);
    console.log(`Desktop window mapped: id=${winId} geom=${rect.w}x${rect.h}+${rect.x}+${rect.y}`);

    const capture = async (fileName) => {
      xdo(opts.display, ['mousemove', '10', '10']);
      await sleep(400);
      const outPath = join(opts.outDir, fileName);
      execFileSync('scrot', ['-o', outPath], { env: { ...process.env, DISPLAY: opts.display }, stdio: 'inherit' });
      return outPath;
    };

    const homePath = await capture('desktop-home.png');

    // Click "Knowledge base" in the left sidebar (relative to window origin).
    xdo(opts.display, ['mousemove', String(rect.x + 90), String(rect.y + 378), 'click', '1']);
    await sleep(3000);
    const kbPath = await capture('desktop-knowledge.png');

    // Click the Settings gear icon in the top-right bar (relative to window origin).
    xdo(opts.display, ['mousemove', String(rect.x + rect.w - 120), String(rect.y + 24), 'click', '1']);
    await sleep(2000);
    const settingsPath = await capture('desktop-settings.png');

    const homePng = decodePng(homePath);
    const kbPng = decodePng(kbPath);
    const settingsPng = decodePng(settingsPath);

    const failures = [];
    for (const [label, png] of [
      ['Home', homePng],
      ['Knowledge Base', kbPng],
      ['Settings', settingsPng],
    ]) {
      const stats = analyzeRegion(png, rect, brand.bg);
      console.log(
        `  ${label}: brandBg=${(stats.brandBgRatio * 100).toFixed(1)}% content=${(stats.contentRatio * 100).toFixed(1)}% white=${(stats.whiteRatio * 100).toFixed(1)}%`,
      );
      if (brand.themeKey === 'dark' && stats.whiteRatio > 0.5) {
        failures.push(`${label} screen is ${(stats.whiteRatio * 100).toFixed(1)}% white under a dark brand (CSS likely blocked by CSP).`);
      }
      if (brand.bg && stats.brandBgRatio < 0.25) {
        failures.push(`${label} screen matched only ${(stats.brandBgRatio * 100).toFixed(1)}% of brand background (expected >= 25%).`);
      }
      if (stats.contentRatio < 0.015) {
        failures.push(`${label} screen appears blank (${(stats.contentRatio * 100).toFixed(2)}% foreground content pixels).`);
      }
    }

    const kbDiff = diffRatio(homePng, kbPng, rect);
    const settingsDiff = diffRatio(homePng, settingsPng, rect);
    console.log(
      `  Navigation diffs: Home->Knowledge=${(kbDiff * 100).toFixed(1)}% Home->Settings=${(settingsDiff * 100).toFixed(1)}%`,
    );
    if (kbDiff < 0.02) {
      failures.push(`Clicking Knowledge Base barely changed the screen (${(kbDiff * 100).toFixed(2)}% pixel diff).`);
    }
    if (settingsDiff < 0.02) {
      failures.push(`Clicking Settings barely changed the screen (${(settingsDiff * 100).toFixed(2)}% pixel diff).`);
    }

    if (failures.length > 0) {
      console.error('dojo-desktop log:\n' + logs.app);
      console.error('smoke:desktop FAILED:');
      for (const f of failures) console.error(`  - ${f}`);
      process.exit(1);
    }

    console.log(`smoke:desktop passed: native desktop rendered styled UI across Home, Knowledge Base, and Settings (${opts.outDir}).`);
  } finally {
    for (const child of children.reverse()) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore already-exited child.
      }
    }
    try {
      execFileSync('pkill', ['-f', join(opts.portableDir, 'dojo-host')], { stdio: 'ignore' });
    } catch {
      // Ignore if sidecar already exited with parent.
    }
    rmSync(xdgTmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
