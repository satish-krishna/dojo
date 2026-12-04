import * as z from 'zod/mini';
import { isShellIcon } from './shell-icons';

/**
 * The brand bundle and the deployment's module list, as zod schemas. These are the one definition of both files: the
 * shell validates what it loads against them, and `npm run check:brand` validates every bundle under `deployments/`
 * against the same schemas before a build ships. It uses `zod/mini`, because the full zod build alone would push the
 * shell past its bundle budget. A brand says how the shell looks and what things are called; which
 * modules a deployment shows is data, and lives in its own file.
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

/** The modules the shell knows how to place. Which of them a deployment switches on is in its module list. */
export const MODULE_IDS = ['home', 'catalog', 'knowledge', 'workflows', 'runs', 'code', 'requests', 'gate'] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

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
  modules: z.strictObject(
    Object.fromEntries(
      MODULE_IDS.map((id) => [id, z.strictObject({ label: words, description: words, icon: iconSchema })]),
    ) as Record<ModuleId, z.ZodMiniObject<{ label: typeof words; description: typeof words; icon: typeof iconSchema }>>,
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

/**
 * The deployment's module list: which modules the side menu shows, in which group and in what order. Home is the first
 * module of the first group. Which modules a deployment shows is data, not brand; the group labels are brand.
 */
export const moduleListSchema = z.strictObject({
  schemaVersion: z.literal(1),
  groups: z
    .array(
      z.strictObject({
        id: z.enum(GROUP_IDS),
        modules: z.array(z.enum(MODULE_IDS)).check(z.minLength(1, 'a group lists at least one module')),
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
    ),
});

export type ModuleList = z.infer<typeof moduleListSchema>;
