import { provideIcons } from '@ng-icons/core';
import {
  lucideBell,
  lucideBookOpen,
  lucideBot,
  lucideBoxes,
  lucideBrain,
  lucideChevronRight,
  lucideCodeXml,
  lucideGitBranch,
  lucideHeadset,
  lucideHouse,
  lucideInbox,
  lucideLayoutGrid,
  lucideLibrary,
  lucideLifeBuoy,
  lucideMoon,
  lucidePlay,
  lucideScrollText,
  lucideSearch,
  lucideSettings,
  lucideShieldCheck,
  lucideSun,
  lucideTriangleAlert,
  lucideWorkflow,
} from '@ng-icons/lucide';

/**
 * The shell's icon set: every icon the shell renders, and the only names a brand may pick with `icon:<name>`. A brand
 * names an icon in kebab case without the `lucide` prefix (`icon:shield-check`), so the bundle does not depend on how
 * the icon library spells its exports.
 */
export const SHELL_ICONS = {
  lucideBell,
  lucideBookOpen,
  lucideBot,
  lucideBoxes,
  lucideBrain,
  lucideChevronRight,
  lucideCodeXml,
  lucideGitBranch,
  lucideHeadset,
  lucideHouse,
  lucideInbox,
  lucideLayoutGrid,
  lucideLibrary,
  lucideLifeBuoy,
  lucideMoon,
  lucidePlay,
  lucideScrollText,
  lucideSearch,
  lucideSettings,
  lucideShieldCheck,
  lucideSun,
  lucideTriangleAlert,
  lucideWorkflow,
} as const;

/** `shield-check` becomes `lucideShieldCheck`. */
export function shellIconName(kebab: string): string {
  return 'lucide' + kebab.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
}

export function isShellIcon(kebab: string): boolean {
  return shellIconName(kebab) in SHELL_ICONS;
}

/** Registers the whole set once, at the application root, so every component can render any icon a brand picks. */
export function provideShellIcons() {
  return provideIcons(SHELL_ICONS);
}
