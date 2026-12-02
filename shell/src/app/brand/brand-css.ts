import { COLOR_TOKENS, type Brand, type BrandTheme } from './brand.schema';

/**
 * Turns a validated brand into the stylesheet that themes the shell: a `:root` block for the light theme and a
 * `:root.dark` block for the dark one, each setting every color token plus the fonts and the radius. The shell injects
 * the result after `styles.css`, so it replaces the unbranded fallback there; `check:brand` runs the template's contrast
 * check over the same text, so what is checked is exactly what ships.
 */
export function brandCss(brand: Brand): string {
  const shared = [
    `--font-sans: ${fontStack(brand.typography.sans, 'sans-serif')};`,
    `--font-mono: ${fontStack(brand.typography.mono, 'monospace')};`,
    `--radius: ${brand.shape.radius};`,
  ];
  return [
    `:root {\n  color-scheme: light;\n${indent([...shared, ...colors(brand.themes.light)])}\n}`,
    `:root.dark {\n  color-scheme: dark;\n${indent(colors(brand.themes.dark))}\n}`,
  ].join('\n\n');
}

function colors(theme: BrandTheme): string[] {
  return COLOR_TOKENS.map((token) => `--${token}: ${theme[token]};`);
}

function indent(lines: string[]): string {
  return lines.map((line) => `  ${line}`).join('\n');
}

/** A family name is quoted and followed by the generic family, so a missing web font still falls back cleanly. */
function fontStack(family: string, generic: string): string {
  return `'${family.replace(/['\\]/g, '')}', system-ui, ${generic}`;
}
