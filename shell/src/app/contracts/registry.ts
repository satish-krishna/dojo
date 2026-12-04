import type { OperationName, Req } from './operations';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** How one operation maps onto an HTTP request. `path` is typed to that operation's request. */
export interface HttpRoute<K extends OperationName> {
  method: HttpMethod;
  path: (req: Req<K>) => string;
  hasBody: boolean;
}

/** The folder a deployment's files are served from: the active one, or a preview under `deployments/`. */
export function deploymentFolder(deployment: string | null): string {
  return deployment ? `deployments/${deployment}/` : 'deployment/';
}

/**
 * HTTP and IPC descriptors for every operation, carried over from jig. The mapped types force every OperationName to
 * appear in both maps, so an operation added to the registry cannot be forgotten on either wire. HTTP paths are
 * relative to the page's base href, so the same build works behind any host path.
 *
 * @capability contracts.transport-registry
 * @intent Compiler-enforced parity: every operation has both an HTTP route and an IPC command.
 * @reuse Add the operation to Operations, then its ROUTES and COMMANDS entry; omissions fail the build.
 */
export const ROUTES: { [K in OperationName]: HttpRoute<K> } = {
  'deployment.brand': { method: 'GET', path: (req) => `${deploymentFolder(req.deployment)}brand.json`, hasBody: false },
  'deployment.modules': {
    method: 'GET',
    path: (req) => `${deploymentFolder(req.deployment)}modules.json`,
    hasBody: false,
  },
  'auth.me': { method: 'GET', path: () => 'api/auth/me', hasBody: false },
  'gate.submit': { method: 'POST', path: () => 'api/gate/submissions', hasBody: true },
};

/** The Tauri command name each operation invokes on the IPC wire. */
export const COMMANDS: { [K in OperationName]: string } = {
  'deployment.brand': 'deployment_brand',
  'deployment.modules': 'deployment_modules',
  'auth.me': 'auth_me',
  'gate.submit': 'gate_submit',
};
