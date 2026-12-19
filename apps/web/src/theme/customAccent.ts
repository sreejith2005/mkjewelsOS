import { focusThemes } from "@jewelos/ui-tokens";

/**
 * Any colour a person picks for Focus becomes a full accent palette for both themes. Every derived
 * colour is checked against the Focus surfaces it sits on (WCAG AA 4.5:1 for text, white text on the
 * hero and sidebar); a colour that would fail is darkened (light theme) or lightened (dark theme)
 * until it passes, so no choice can make text unreadable. Only validated #RRGGBB values are accepted.
 */
export type Rgb = readonly [number, number, number];
export type AccentPalette = Readonly<{ accent: Rgb; onAccent: Rgb; soft: Rgb; heroA: Rgb; heroB: Rgb; heroC: Rgb; sidebarA: Rgb; sidebarB: Rgb }>;

const WHITE: Rgb = [255, 255, 255];
const INK: Rgb = [21, 19, 17];
const BLACK: Rgb = [0, 0, 0];

export function parseHex(value: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!match?.[1]) return null;
  const hex = match[1];
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

export function toHex(rgb: Rgb): string {
  return `#${rgb.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((part) => { const c = part / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const mix = (a: Rgb, b: Rgb, amount: number): Rgb => [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount];
const round = (rgb: Rgb): Rgb => [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])];

/** Moves `colour` toward `toward` in small steps until it reaches `ratio` against every background. */
function repair(colour: Rgb, backgrounds: readonly Rgb[], toward: Rgb, ratio = 4.5): Rgb {
  // Checked on the rounded colour that is actually used, so rounding can never undo the fix.
  let current = round(colour);
  for (let step = 1; step <= 40 && backgrounds.some((background) => contrast(current, background) < ratio); step += 1) current = round(mix(colour, toward, step / 40));
  return current;
}

const hexList = (values: readonly string[]): Rgb[] => values.map((value) => parseHex(value)).filter((value): value is Rgb => value !== null);
const LIGHT_SURFACES = hexList([focusThemes.light.obsidian, focusThemes.light.taskBg, focusThemes.light.taskMuted]);
const DARK_SURFACES = hexList([focusThemes.dark.obsidian, focusThemes.dark.taskBg, focusThemes.dark.taskMuted]);
const SIDEBAR_GREY: Rgb = [122, 106, 108];

export function deriveAccentPalette(base: Rgb, theme: "light" | "dark"): AccentPalette {
  const surfaces = theme === "light" ? LIGHT_SURFACES : DARK_SURFACES;
  const accent = theme === "light" ? repair(base, surfaces, BLACK) : repair(base, surfaces, WHITE);
  const onAccent = contrast(WHITE, accent) >= 4.5 ? WHITE : INK;
  const heroB = repair(theme === "light" ? base : mix(base, BLACK, 0.35), [WHITE], BLACK);
  const heroA = repair(round(mix(heroB, WHITE, 0.12)), [WHITE], BLACK);
  const heroC = round(mix(heroB, BLACK, 0.25));
  const sidebarA = repair(mix(base, theme === "light" ? SIDEBAR_GREY : [40, 30, 34], 0.55), [WHITE], BLACK);
  const sidebarB = round(mix(sidebarA, BLACK, 0.05));
  const soft = round(theme === "light" ? mix(base, WHITE, 0.86) : mix(base, [28, 18, 21], 0.78));
  return { accent, onAccent, soft, heroA, heroB, heroC, sidebarA, sidebarB };
}

const triple = (rgb: Rgb) => `${rgb[0]} ${rgb[1]} ${rgb[2]}`;

/** The variables index.css reads under [data-focus-accent="custom"] (one set per theme). */
export function customAccentVariables(hex: string): Record<string, string> | null {
  const base = parseHex(hex);
  if (!base) return null;
  const out: Record<string, string> = {};
  for (const theme of ["light", "dark"] as const) {
    const palette = deriveAccentPalette(base, theme);
    for (const [key, value] of Object.entries(palette)) out[`--custom-${theme}-${key}`] = triple(value);
  }
  return out;
}
