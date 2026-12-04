import * as z from 'zod/mini';
import { isShellIcon } from './shell-icons';

/**
 * The brand bundle and the deployment's module list, as zod schemas. These are the one definition of both files: the
 * shell validates what it loads against them, and `npm run check:brand` validates every bundle under `deployments/`
 * against the same schemas before a build ships. It uses `zod/mini`, because the full zod build alone would push the
 * shell past its bundle budget. A brand says how the shell looks and what things are called; which modules a
 * deployment shows — and which external federated remotes back them — is data, and lives in its own file.
 */

/** Six-digit hex only, so the contrast check can do its arithmetic on every color a brand supplies. */
const hex = z.string().check(z.regex(/^#[0-9a-fA-F]{6}$/, 'a color is six-digit hex, for example #1e92d8'));

/**
 * Every color token the shell and its primitives read. A brand supplies each of them for both themes; the keys are the
 * CSS custom property names without the leading dashes.
 */
export const COLOR_TOKENS = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'destructive-foreground',
  'border',
  'input',
  'ring',
  'success',
  'success-foreground',
  'warning',
  'warning-foreground',
  'info',
  'info-foreground',
  'sidebar',
  'sidebar-foreground',
  'sidebar-primary',
  'sidebar-primary-foreground',
  'sidebar-accent',
  'sidebar-accent-foreground',
  'sidebar-muted',
  'sidebar-muted-foreground',
  'sidebar-border',
  'sidebar-ring',
] as const;

export type ColorToken = (typeof COLOR_TOKENS)[number];

export const themeSchema = z.strictObject(
  Object.fromEntries(COLOR_TOKENS.map((token) => [token, hex])) as Record<ColorToken, typeof hex>,
);

/**
 * A module identifier: lowercase kebab-case slug so external federated modules can be switched on purely through
 * deployment data without recompiling the shell.
 */
export const moduleIdSchema = z
  .string()
  .check(z.regex(/^[a-z][a-z0-9-]*$/, 'a module id is lowercase kebab-case, for example support-requests'));
export type ModuleId = z.infer<typeof moduleIdSchema>;

/** The side menu's groups: modules used every day, then the ones set up once and changed rarely. */
export const GROUP_IDS = ['daily', 'setup'] as const;
export type GroupId = (typeof GROUP_IDS)[number];

/**
 * An icon is either a seal (one character drawn in the seal style) or a named icon from the shell's icon set, so a
 * brand chooses between them without code. Named icons are checked against the set when the bundle loads.
 */
export const iconSchema = z.string().check(
  z.regex(/^(seal:.|icon:[a-z][a-z0-9]*(-[a-z0-9]+)*)$/u, 'an icon is "seal:<one character>" or "icon:<name>"'),
  z.refine(
    (icon: string) => !icon.startsWith('icon:') || isShellIcon(icon.slice('icon:'.length)),
    'a named icon is one of the shell icon set (src/app/brand/shell-icons.ts)',
  ),
);

const relativeAsset = z.string().check(
  z.regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/, 'an asset is a path relative to the bundle folder'),
  z.refine((path: string) => !path.split('/').includes('..'), 'an asset path stays inside the bundle folder'),
);

const words = z.string().check(z.trim(), z.minLength(1, 'this cannot be empty'));

export const brandModuleSchema = z.strictObject({
  label: words,
  description: words,
  icon: iconSchema,
});
export type BrandModule = z.infer<typeof brandModuleSchema>;

export const brandSchema = z.strictObject({
  schemaVersion: z.literal(1),
  product: z.strictObject({
    name: words,
    shortName: words,
    tagline: words,
  }),
  assets: z.strictObject({
    logoMark: relativeAsset,
    favicon: relativeAsset,
  }),
  typography: z.strictObject({
    sans: words,
    mono: words,
    stylesheet: z.optional(relativeAsset),
  }),
  shape: z.strictObject({
    radius: z.string().check(z.regex(/^\d+(\.\d+)?(rem|px)$/, 'a radius is a length in rem or px')),
  }),
  themes: z.strictObject({
    light: themeSchema,
    dark: themeSchema,
  }),
  defaultTheme: z.enum(['light', 'dark']),
  modules: z.record(moduleIdSchema, brandModuleSchema).check(
    z.refine((modules: Record<string, BrandModule>) => 'home' in modules, 'modules must define an entry for home'),
  ),
  groups: z.strictObject(
    Object.fromEntries(GROUP_IDS.map((id) => [id, z.strictObject({ label: words })])) as Record<
      GroupId,
      z.ZodMiniObject<{ label: typeof words }>
    >,
  ),
  terms: z.strictObject({
    gate: words,
    run: words,
    approver: words,
    flavor: words,
  }),
});

export type Brand = z.infer<typeof brandSchema>;
export type BrandTheme = z.infer<typeof themeSchema>;

const safeRemoteEntry = z.string().check(
  z.trim(),
  z.minLength(1, 'remoteEntry cannot be empty'),
  z.refine(
    (value: string) =>
      (value.startsWith('/') && !value.startsWith('//') && !value.split('/').includes('..')) ||
      /^https?:\/\/[^/\s]+/i.test(value),
    'remoteEntry must be a host-relative path (for example /remotes/requests/remoteEntry.json) or an http(s) URL',
  ),
);

const exposedModulePath = z.string().check(
  z.regex(/^\.\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/, 'exposed module must be a relative export such as ./routes'),
  z.refine((value: string) => !value.split('/').includes('..'), 'exposed module cannot traverse upward'),
);

const safeApiPrefix = z
  .string()
  .check(z.regex(/^\/api\/modules\/[a-z][a-z0-9-]*$/, 'apiPrefix must match /api/modules/<module-id>'));

/**
 * Federated remote descriptor for an external module switched on in `modules.json` (`schemaVersion: 2`).
 */
export const remoteModuleSchema = z.strictObject({
  remoteEntry: safeRemoteEntry,
  exposedRoutes: z.optional(exposedModulePath),
  exposedManifest: z.optional(exposedModulePath),
  apiPrefix: z.optional(safeApiPrefix),
});

export type RemoteModuleConfig = z.infer<typeof remoteModuleSchema>;

const moduleGroupsSchema = z
  .array(
    z.strictObject({
      id: z.enum(GROUP_IDS),
      modules: z.array(moduleIdSchema).check(z.minLength(1, 'a group lists at least one module')),
    }),
  )
  .check(
    z.minLength(1, 'list at least one group'),
    z.refine((groups: { modules: ModuleId[] }[]) => groups[0]?.modules[0] === 'home', 'the first module is home'),
    z.refine(
      (groups: { id: GroupId }[]) => new Set(groups.map((g) => g.id)).size === groups.length,
      'a group is listed once',
    ),
    z.refine((groups: { modules: ModuleId[] }[]) => {
      const all = groups.flatMap((g) => g.modules);
      return new Set(all).size === all.length;
    }, 'a module is listed once'),
  );

/**
 * The deployment's module list: which modules the side menu shows, in which group and in what order, and (in
 * `schemaVersion: 2`) which federated remotes back external modules. Home is the first module of the first group.
 * Which modules a deployment shows is data, not brand; the group labels and module labels are brand.
 */
export const moduleListSchema = z
  .strictObject({
    schemaVersion: z.union([z.literal(1), z.literal(2)]),
    groups: moduleGroupsSchema,
    remotes: z.optional(z.record(moduleIdSchema, remoteModuleSchema)),
  })
  .check(
    z.refine(
      (list: { schemaVersion: 1 | 2; remotes?: Record<string, RemoteModuleConfig> }) =>
        list.schemaVersion === 2 || !list.remotes || Object.keys(list.remotes).length === 0,
      'remotes requires schemaVersion 2',
    ),
    z.refine(
      (list: { groups: { modules: ModuleId[] }[]; remotes?: Record<string, RemoteModuleConfig> }) => {
        if (!list.remotes) return true;
        const enabled = new Set(list.groups.flatMap((g) => g.modules));
        return Object.keys(list.remotes).every((id) => id !== 'home' && enabled.has(id));
      },
      'every remote key must match an enabled non-home module in groups',
    ),
  );

export type ModuleList = z.infer<typeof moduleListSchema>;

/**
 * Cross-file check shared by BrandService and `npm run check:brand`: every module enabled in `modules.json` must have
 * a brand entry in `brand.json`, so an external module can never render half-branded.
 */
export function validateDeploymentCrossFile(brand: Brand, modules: ModuleList): string[] {
  const issues: string[] = [];
  for (const group of modules.groups) {
    for (const id of group.modules) {
      if (!(id in brand.modules)) {
        issues.push(`modules.${id}: enabled in modules.json but missing from brand.json`);
      }
    }
  }
  return issues;
}
