import * as z from 'zod/mini';

/** The current version of `@satish-krishna/dojo-shell-contract` provided by the shell. */
export const DOJO_CONTRACT_VERSION = '0.2.1';

const semver = z.string().check(z.regex(/^\d+\.\d+\.\d+$/, 'version must be major.minor.patch'));
const semverRange = z.string().check(z.regex(/^\^?\d+\.\d+\.\d+$/, 'contractRange must be "^major.minor.patch" or exact "major.minor.patch"'));
const slug = z.string().check(z.regex(/^[a-z][a-z0-9-]*$/, 'id must be lowercase kebab-case'));
const nonEmpty = z.string().check(z.trim(), z.minLength(1, 'cannot be empty'));

/**
 * Schema for the static `./manifest` entry point exported by every federated Dojo module.
 */
export const dojoModuleManifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: slug,
  version: semver,
  contractRange: semverRange,
  requiredScopes: z.optional(z.array(nonEmpty)),
  supportsStreaming: z.optional(z.boolean()),
  gateResourceTypes: z.optional(z.array(nonEmpty)),
});

export type DojoModuleManifest = z.infer<typeof dojoModuleManifestSchema>;

/**
 * Checks whether a module's declared `contractRange` (`^major.minor.patch` or exact `major.minor.patch`) is satisfied
 * by the host shell's contract version.
 */
export function isContractCompatible(range: string, hostVersion: string = DOJO_CONTRACT_VERSION): boolean {
  const host = parseSemver(hostVersion);
  if (!host) return false;
  const caret = range.startsWith('^');
  const target = parseSemver(caret ? range.slice(1) : range);
  if (!target) return false;

  if (!caret) {
    return host[0] === target[0] && host[1] === target[1] && host[2] === target[2];
  }
  if (target[0] > 0) {
    return (
      host[0] === target[0] &&
      (host[1] > target[1] || (host[1] === target[1] && host[2] >= target[2]))
    );
  }
  return host[0] === 0 && host[1] === target[1] && host[2] >= target[2];
}

function parseSemver(value: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}
