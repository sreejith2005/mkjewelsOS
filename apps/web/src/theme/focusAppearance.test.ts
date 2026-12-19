// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyFocusAppearance, DEFAULT_FOCUS_APPEARANCE, FOCUS_ACCENTS, parseFocusAppearance } from "./focusAppearance";
import { contrast, deriveAccentPalette, parseHex } from "./customAccent";
import { topPerformers } from "@/features/home/focus/FocusHomeView";

describe("Focus appearance", () => {
  it("falls back to the defaults for missing or broken values", () => {
    expect(parseFocusAppearance(null)).toEqual(DEFAULT_FOCUS_APPEARANCE);
    expect(parseFocusAppearance("not json")).toEqual(DEFAULT_FOCUS_APPEARANCE);
    expect(parseFocusAppearance(JSON.stringify({ accent: "neon", frost: 400, sidebar: "sideways", reduceMotion: "yes" }))).toEqual({ ...DEFAULT_FOCUS_APPEARANCE, frost: 100 });
    expect(parseFocusAppearance(JSON.stringify({ accent: "emerald", frost: 12.4, sidebar: "dock", reduceMotion: true }))).toEqual({ ...DEFAULT_FOCUS_APPEARANCE, accent: "emerald", frost: 12, reduceMotion: true, sidebar: "dock" });
  });

  it("offers six accents, each with a swatch from the token file", () => {
    expect(FOCUS_ACCENTS.map((accent) => accent.id)).toEqual(["berry", "coral", "emerald", "sapphire", "amber", "violet"]);
    for (const accent of FOCUS_ACCENTS) expect(accent.swatch).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it("sets the attributes and variables the stylesheet reads", () => {
    const root = document.createElement("html");
    applyFocusAppearance({ ...DEFAULT_FOCUS_APPEARANCE, accent: "violet", frost: 0, reduceMotion: true, sidebar: "open" }, root);
    expect(root.dataset.focusAccent).toBe("violet");
    expect(root.dataset.focusReduceMotion).toBe("true");
    expect(root.style.getPropertyValue("--focus-blur")).toBe("0.0px");
    applyFocusAppearance({ ...DEFAULT_FOCUS_APPEARANCE, accent: "berry", frost: 100, reduceMotion: false, sidebar: "dock" }, root);
    expect(root.dataset.focusReduceMotion).toBeUndefined();
    expect(root.style.getPropertyValue("--focus-panel-alpha")).toBe("0.820");
  });
});

describe("Today's top performers", () => {
  const row = (name: string, assigned: number, completed: number) => ({ user_profile_id: name, employee_name: name, assigned, completed, remaining: assigned - completed, overdue: 0, branch_id: "b", branch_name: "B", department_id: null, department_name: null });
  it("ranks people with work by share done, then by how much they finished, and skips those with nothing done", () => {
    const ranked = topPerformers([row("Asha", 4, 2), row("Bina", 2, 2), row("Chetan", 5, 0), row("Dev", 6, 3), row("Esha", 0, 0)]);
    expect(ranked.map((item) => item.employee_name)).toEqual(["Bina", "Dev", "Asha"]);
    expect(topPerformers([row("A", 1, 1), row("B", 1, 1), row("C", 1, 1)], 2)).toHaveLength(2);
  });
});

describe("custom accent colours", () => {
  it("keeps any valid colour, rejects anything else and caps saved colours", () => {
    const parsed = parseFocusAppearance(JSON.stringify({ accent: "custom", customColor: "#00ff7f", savedColors: ["#123456", "nope", "#123456", "url(x)", ...Array.from({ length: 20 }, (_, index) => `#0000${String(index).padStart(2, "0")}`)] }));
    expect(parsed.accent).toBe("custom");
    expect(parsed.customColor).toBe("#00FF7F");
    expect(parsed.savedColors[0]).toBe("#123456");
    expect(parsed.savedColors).toHaveLength(12);
    expect(parseFocusAppearance(JSON.stringify({ accent: "custom", customColor: "red; background:url(x)" })).customColor).toBe(DEFAULT_FOCUS_APPEARANCE.customColor);
  });

  it("makes every colour readable in both themes, however light or dark", () => {
    for (const hex of ["#FFFF00", "#FFFFFF", "#000000", "#00FF7F", "#7D1940", "#87CEEB"]) {
      const base = parseHex(hex);
      if (!base) throw new Error(hex);
      for (const theme of ["light", "dark"] as const) {
        const palette = deriveAccentPalette(base, theme);
        const surfaces = (theme === "light" ? ["#E8D2CC", "#F4E6E8", "#E6DADA"] : ["#1C1215", "#2F1D23", "#3A252C"]).map((value) => parseHex(value) ?? [0, 0, 0] as const);
        for (const surface of surfaces) expect(contrast(palette.accent, surface), `${hex} ${theme} accent`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette.onAccent, palette.accent), `${hex} ${theme} on accent`).toBeGreaterThanOrEqual(4.5);
        for (const fill of [palette.heroA, palette.heroB, palette.sidebarA]) expect(contrast([255, 255, 255], fill), `${hex} ${theme} white on fill`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("writes only rgb triples for a custom colour and clears them for a preset", () => {
    const root = document.createElement("html");
    applyFocusAppearance({ ...DEFAULT_FOCUS_APPEARANCE, accent: "custom", customColor: "#1F9E78" }, root);
    expect(root.dataset.focusAccent).toBe("custom");
    expect(root.style.getPropertyValue("--custom-light-accent")).toMatch(/^\d+ \d+ \d+$/);
    applyFocusAppearance({ ...DEFAULT_FOCUS_APPEARANCE, accent: "emerald" }, root);
    expect(root.style.getPropertyValue("--custom-light-accent")).toBe("");
  });
});
