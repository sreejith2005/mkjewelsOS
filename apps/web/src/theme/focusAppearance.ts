import { useSyncExternalStore } from "react";
import { focusAccents } from "@jewelos/ui-tokens";
import { customAccentVariables, parseHex, toHex } from "./customAccent";

/**
 * Focus appearance: each person's own choices for the Focus presentation on
 * this device (Settings > Appearance). Accent colour, how frosted the panels
 * are, reduced motion and whether the menu shows labels ("open") or folds into
 * an icon dock. Kept in this browser only, like light/dark; nothing here
 * decides access or reaches the server. Classic ignores all of it.
 */
export type FocusAccent = "berry" | "coral" | "emerald" | "sapphire" | "amber" | "violet";
export type FocusSidebarMode = "open" | "dock";
/** `accent: "custom"` uses `customColor` (any #RRGGBB, made readable by customAccent.ts); `savedColors` are the person's own swatches. */
export type FocusAppearance = Readonly<{ accent: FocusAccent | "custom"; customColor: string; savedColors: readonly string[]; frost: number; reduceMotion: boolean; sidebar: FocusSidebarMode }>;
export const MAX_SAVED_COLORS = 12;

const ACCENT_LABELS: Readonly<Record<FocusAccent, string>> = { berry: "Berry", coral: "Coral", emerald: "Emerald", sapphire: "Sapphire", amber: "Amber", violet: "Violet" };
/** The swatch is the accent's hero colour, from the token file. */
export const FOCUS_ACCENTS: ReadonlyArray<Readonly<{ id: FocusAccent; label: string; swatch: string }>> = (Object.keys(ACCENT_LABELS) as FocusAccent[])
  .map((id) => ({ id, label: ACCENT_LABELS[id], swatch: focusAccents[id].light.heroA }));

export const DEFAULT_FOCUS_APPEARANCE: FocusAppearance = { accent: "berry", customColor: "#7D1940", savedColors: [], frost: 40, reduceMotion: false, sidebar: "open" };
const KEY = "jewelos.focus-appearance";
const listeners = new Set<() => void>();
let cached: FocusAppearance | null = null;

function isAccent(value: unknown): value is FocusAccent {
  return FOCUS_ACCENTS.some((accent) => accent.id === value);
}

/** Reads the saved choices; anything missing or unreadable falls back to the defaults. */
export function parseFocusAppearance(raw: string | null): FocusAppearance {
  if (!raw) return DEFAULT_FOCUS_APPEARANCE;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof FocusAppearance, unknown>>;
    const frost = typeof value.frost === "number" && Number.isFinite(value.frost) ? Math.min(100, Math.max(0, Math.round(value.frost))) : DEFAULT_FOCUS_APPEARANCE.frost;
    const customColor = typeof value.customColor === "string" && parseHex(value.customColor) ? toHex(parseHex(value.customColor) ?? [0, 0, 0]) : DEFAULT_FOCUS_APPEARANCE.customColor;
    const savedColors = Array.isArray(value.savedColors) ? [...new Set(value.savedColors.filter((item): item is string => typeof item === "string" && parseHex(item) !== null).map((item) => toHex(parseHex(item) ?? [0, 0, 0])))].slice(0, MAX_SAVED_COLORS) : [];
    return {
      accent: value.accent === "custom" || isAccent(value.accent) ? value.accent : DEFAULT_FOCUS_APPEARANCE.accent,
      customColor,
      savedColors,
      frost,
      reduceMotion: value.reduceMotion === true,
      sidebar: value.sidebar === "dock" ? "dock" : "open",
    };
  } catch {
    return DEFAULT_FOCUS_APPEARANCE;
  }
}

export function readFocusAppearance(): FocusAppearance {
  if (cached) return cached;
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(KEY); } catch { /* blocked storage: defaults */ }
  cached = parseFocusAppearance(raw);
  return cached;
}

export function updateFocusAppearance(change: Partial<FocusAppearance>): void {
  cached = parseFocusAppearance(JSON.stringify({ ...readFocusAppearance(), ...change }));
  try { window.localStorage.setItem(KEY, JSON.stringify(cached)); } catch { /* still applies for this page */ }
  applyFocusAppearance(cached);
  for (const listener of listeners) listener();
}

/** Sets the attributes and variables index.css reads under html[data-interface="focus"]. */
export function applyFocusAppearance(value: FocusAppearance = readFocusAppearance(), root: HTMLElement = document.documentElement): void {
  root.dataset.focusAccent = value.accent;
  // A custom colour is written as validated rgb triples only (never raw CSS); index.css maps them per theme.
  const variables = value.accent === "custom" ? customAccentVariables(value.customColor) : null;
  // CSSStyleDeclaration is not iterable everywhere (older WebViews, jsdom): walk it by index.
  const existing: string[] = [];
  for (let index = 0; index < root.style.length; index += 1) { const name = root.style.item(index); if (name.startsWith("--custom-")) existing.push(name); }
  for (const name of existing) root.style.removeProperty(name);
  if (variables) for (const [name, triple] of Object.entries(variables)) root.style.setProperty(name, triple);
  if (value.reduceMotion) root.dataset.focusReduceMotion = "true"; else delete root.dataset.focusReduceMotion;
  // 0 = solid panels, 100 = strongly frosted.
  root.style.setProperty("--focus-blur", `${(value.frost * 0.2).toFixed(1)}px`);
  root.style.setProperty("--focus-panel-alpha", (0.98 - value.frost * 0.0016).toFixed(3));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useFocusAppearance(): FocusAppearance {
  return useSyncExternalStore(subscribe, readFocusAppearance, () => DEFAULT_FOCUS_APPEARANCE);
}
