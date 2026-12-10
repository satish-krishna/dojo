import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..');
export const SHELL_DIST_PATH = join(REPO_ROOT, 'shell', 'dist', 'shell', 'browser');
export const DEPLOYMENTS_ROOT_PATH = join(REPO_ROOT, 'shell', 'deployments');
export const HOST_DLL_PATH = join(REPO_ROOT, 'host', 'Dojo.Host', 'bin', 'Release', 'net10.0', 'Dojo.Host.dll');
export const FAKE_KATA_PATH = join(HERE, 'fake-kata-e2e.mjs');

export interface DojoHostOptions {
  readonly deployment?: string;
  readonly devSubject?: string;
  readonly devName?: string;
  readonly allowLocalRepos?: boolean;
  readonly allowLocalKnowledgeRepos?: boolean;
  readonly kataBinaryPath?: string;
  readonly extraEnv?: Readonly<Record<string, string>>;
}

async function allocateFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate loopback port')));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolvePort(port)));
    });
  });
}

/**
 * Manages an isolated `Dojo.Host` process backed by an ephemeral `<dataDir>` for E2E specs.
 * Exposes disk-assertion helpers for `workflows/`, `catalog/`, `context/`, and `repos/`.
 */
export class DojoHostHandle {
  private output = '';
  private exited: { code: number | null; signal: NodeJS.Signals | null } | null = null;

  private constructor(
    readonly baseUrl: string,
    readonly tempRoot: string,
    readonly dataDir: string,
    private readonly proc: ChildProcess,
  ) {
    proc.stdout?.on('data', (chunk: Buffer) => {
      this.output += chunk.toString();
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      this.output += chunk.toString();
    });
    proc.on('exit', (code, signal) => {
      this.exited = { code, signal };
    });
  }

  static async start(options: DojoHostOptions = {}): Promise<DojoHostHandle> {
    if (!existsSync(HOST_DLL_PATH)) {
      throw new Error(`Missing built Dojo.Host binary at ${HOST_DLL_PATH}. Run "npm run build:host" first.`);
    }
    if (!existsSync(join(SHELL_DIST_PATH, 'index.html'))) {
      throw new Error(`Missing built Angular shell at ${SHELL_DIST_PATH}. Run "npm run build:shell" first.`);
    }

    const tempRoot = mkdtempSync(join(tmpdir(), 'dojo-e2e-'));
    const dataDir = join(tempRoot, 'dojo-data');
    mkdirSync(dataDir, { recursive: true });

    const port = await allocateFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const deployment = options.deployment ?? 'dojo';

    const proc = spawn('dotnet', [HOST_DLL_PATH, '--urls', baseUrl], {
      cwd: join(REPO_ROOT, 'host', 'Dojo.Host'),
      env: {
        ...process.env,
        ASPNETCORE_ENVIRONMENT: 'Development',
        Host__DataPath: dataDir,
        Host__ShellDistPath: SHELL_DIST_PATH,
        Host__DeploymentPath: join(DEPLOYMENTS_ROOT_PATH, deployment),
        Host__DeploymentsRootPath: DEPLOYMENTS_ROOT_PATH,
        Host__Auth__DevIdentity__Subject: options.devSubject ?? 'user:e2e',
        Host__Auth__DevIdentity__Name: options.devName ?? 'Alex Rivera',
        Host__Knowledge__SampleFixturesPath: join(REPO_ROOT, 'knowledge', 'samples'),
        Host__Knowledge__TemplatesRootPath: join(REPO_ROOT, 'knowledge'),
        Host__Knowledge__AllowLocalRepositories: String(options.allowLocalKnowledgeRepos ?? true),
        Host__Repos__AllowLocalUrls: String(options.allowLocalRepos ?? true),
        Kata__BinaryPath: options.kataBinaryPath ?? FAKE_KATA_PATH,
        KATA_FAKE_KEYRING: join(tempRoot, 'fake-kata-keyring.json'),
        ...(options.extraEnv ?? {}),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const handle = new DojoHostHandle(baseUrl, tempRoot, dataDir, proc);
    await handle.waitUntilHealthy();
    return handle;
  }

  private async waitUntilHealthy(): Promise<void> {
    for (let attempt = 0; attempt < 160; attempt++) {
      if (this.exited) {
        throw new Error(`Dojo.Host exited before becoming healthy (${JSON.stringify(this.exited)}):\n${this.output}`);
      }
      try {
        const res = await fetch(`${this.baseUrl}/healthz`);
        if (res.ok) return;
      } catch {
        // Retry until Kestrel binds.
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Dojo.Host did not become healthy at ${this.baseUrl}/healthz:\n${this.output}`);
  }

  get logs(): string {
    return this.output;
  }

  pathInData(...segments: string[]): string {
    return join(this.dataDir, ...segments);
  }

  catalogFileExists(...segments: string[]): boolean {
    return existsSync(this.pathInData('catalog', ...segments));
  }

  contextExists(...segments: string[]): boolean {
    return existsSync(this.pathInData('context', ...segments));
  }

  repoExists(...segments: string[]): boolean {
    return existsSync(this.pathInData('repos', ...segments));
  }

  workflowsDbExists(): boolean {
    return existsSync(this.pathInData('workflows', 'shokunin.db'));
  }

  readJsonInData<T = unknown>(...segments: string[]): T {
    return JSON.parse(readFileSync(this.pathInData(...segments), 'utf8')) as T;
  }

  async stop(): Promise<void> {
    if (!this.exited) {
      this.proc.kill('SIGTERM');
      await new Promise<void>((resolveStop) => {
        const timer = setTimeout(() => {
          if (!this.exited) this.proc.kill('SIGKILL');
          resolveStop();
        }, 5000);
        this.proc.once('exit', () => {
          clearTimeout(timer);
          resolveStop();
        });
      });
    }
    try {
      rmSync(this.tempRoot, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup.
    }
  }
}
