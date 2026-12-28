import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { focusAccents, focusThemes, themes } from "@jewelos/ui-tokens";

// The Focus palette is declared twice: as CSS variables (what the web app draws)
// and in @jewelos/ui-tokens (what other clients and docs read). This keeps them
// equal and checks the contrast the design promises (WCAG 2.2 AA).
const css = readFileSync(resolve(__dirname, "../index.css"), "utf8");

const cssName: Record<string, string> = {
  obsidian: "obsidian", charcoal: "charcoal", champagne: "champagne", softGrey: "soft-grey", white: "white",
  gold: "gold", goldSecondary: "gold-secondary", onGold: "on-gold", danger: "danger", success: "success", warning: "warning",
  taskBg: "task-bg", taskMuted: "task-muted", taskBorder: "task-border", taskText: "task-text", taskTextMuted: "task-text-muted",
  taskAccent: "task-accent", taskAccentSoft: "task-accent-soft", taskOverdue: "task-overdue", taskWarning: "task-warning",
  shadow: "shadow", fieldBorder: "field-border", brandGold: "brand-gold",
};

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Missing ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

function cssColour(source: string, name: string): string {
  const match = new RegExp(`--color-${name}: (\\d+) (\\d+) (\\d+);`).exec(source);
  if (!match) throw new Error(`Missing --color-${name}`);
  return `#${match.slice(1).map((part) => Number(part).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function cssVariable(source: string, variable: string): string {
  const match = new RegExp(`${variable}: (\\d+) (\\d+) (\\d+);`).exec(source);
  if (!match) throw new Error(`Missing ${variable}`);
  return `#${match.slice(1).map((part) => Number(part).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const blocks = {
  light: block('html[data-interface="focus"]'),
  dark: block('html[data-interface="focus"][data-theme="dark"]'),
} as const;

describe("Focus tokens", () => {
  for (const theme of ["light", "dark"] as const) {
    const palette = focusThemes[theme];

    it(`index.css matches @jewelos/ui-tokens in ${theme}`, () => {
      for (const [key, name] of Object.entries(cssName)) {
        expect(cssColour(blocks[theme], name), `${theme} ${key}`).toBe(palette[key as keyof typeof palette].toUpperCase());
      }
    });

    it(`meets text contrast in ${theme}`, () => {
      for (const surface of [palette.obsidian, palette.taskBg, palette.taskMuted]) {
        for (const text of [palette.taskText, palette.taskTextMuted, palette.goldSecondary, palette.danger, palette.success, palette.warning]) {
          expect(contrast(text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrast(palette.onGold, palette.gold), "text on the action colour").toBeGreaterThanOrEqual(4.5);
    });

    it(`keeps essential boundaries at 3:1 in ${theme}`, () => {
      expect(contrast(palette.fieldBorder, palette.taskBg)).toBeGreaterThanOrEqual(3);
      expect(contrast(palette.fieldBorder, palette.obsidian)).toBeGreaterThanOrEqual(3);
      expect(contrast(palette.gold, palette.obsidian)).toBeGreaterThanOrEqual(3);
    });

    it(`keeps errors distinct from the brand action in ${theme}`, () => {
      expect(palette.danger).not.toBe(palette.gold);
      expect(palette.taskOverdue).not.toBe(palette.taskAccent);
    });
  }
});

describe("Focus accent themes", () => {
  const accentVars = { accent: ["--color-gold", "--color-gold-secondary", "--color-task-accent"], onAccent: ["--color-on-gold"], soft: ["--color-task-accent-soft"], heroA: ["--focus-hero-a"], heroB: ["--focus-hero-b"], heroC: ["--focus-hero-c"], sidebarA: ["--focus-sidebar-a"], sidebarB: ["--focus-sidebar-b"] } as const;
  for (const [name, themes] of Object.entries(focusAccents)) {
    for (const theme of ["light", "dark"] as const) {
      const accent = themes[theme];
      const surfaces = focusThemes[theme];
      it(`${name} ${theme}: index.css matches the token file`, () => {
        const css = block(`html[data-interface="focus"][data-focus-accent="${name}"]${theme === "dark" ? '[data-theme="dark"]' : ""}`);
        for (const [key, variables] of Object.entries(accentVars)) {
          for (const variable of variables) expect(cssVariable(css, variable), `${name} ${theme} ${variable}`).toBe(accent[key as keyof typeof accent].toUpperCase());
        }
      });
      it(`${name} ${theme}: meets contrast`, () => {
        for (const surface of [surfaces.obsidian, surfaces.taskBg, surfaces.taskMuted]) expect(contrast(accent.accent, surface), `${accent.accent} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(accent.onAccent, accent.accent)).toBeGreaterThanOrEqual(4.5);
        for (const fill of [accent.heroA, accent.heroB, accent.heroC, accent.sidebarA, accent.sidebarB]) expect(contrast("#FFFFFF", fill), `white on ${fill}`).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe("Premium design tints (docs/design/premium)", () => {
  const roots = { light: block(":root"), dark: block('html[data-theme="dark"], .surface-dark') } as const;
  const muted = { light: "--color-task-text-muted", dark: "--color-task-text-muted" } as const;
  for (const theme of ["light", "dark"] as const) {
    it(`keeps each tint readable with its own ink in ${theme}`, () => {
      for (const tint of ["gold", "green", "rose", "amber", "slate"]) {
        expect(contrast(cssVariable(roots[theme], `--tint-${tint}-ink`), cssVariable(roots[theme], `--tint-${tint}`)), tint).toBeGreaterThanOrEqual(4.5);
        // The inks also carry status text on cards.
        expect(contrast(cssVariable(roots[theme], `--tint-${tint}-ink`), cssColour(roots[theme], "task-bg")), `${tint} on a card`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(cssVariable(roots[theme], muted[theme]), cssColour(roots[theme], "obsidian"))).toBeGreaterThanOrEqual(4.5);
    });
  }
  it("keeps text on the dark card readable", () => {
    for (const ink of ["--hero-text", "--hero-muted", "--hero-gold"]) expect(contrast(cssVariable(roots.light, ink), cssVariable(roots.light, "--hero"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(cssVariable(roots.light, "--hero-on-green"), cssVariable(roots.light, "--hero-green"))).toBeGreaterThanOrEqual(4.5);
  });
});

describe("Labels on pages people read for long (.reading)", () => {
  const surfaces = { light: ["obsidian", "task-bg", "task-muted"], dark: ["obsidian", "task-bg", "task-muted"] } as const;
  const classic = { light: block(":root"), dark: block('html[data-theme="dark"], .surface-dark') } as const;
  for (const theme of ["light", "dark"] as const) {
    it(`reach 6:1 in ${theme}, in both presentations, and match the token file`, () => {
      const label = cssColour(classic[theme], "task-text-label");
      expect(label).toBe(themes[theme].taskTextLabel);
      for (const name of surfaces[theme]) expect(contrast(label, cssColour(classic[theme], name)), name).toBeGreaterThanOrEqual(6);
      for (const tint of ["gold", "green", "rose", "amber", "slate"]) expect(contrast(label, cssVariable(classic[theme], `--tint-${tint}`)), tint).toBeGreaterThanOrEqual(6);
      const focus = focusThemes[theme];
      expect(cssColour(blocks[theme], "task-text-label")).toBe(focus.taskTextLabel);
      for (const surface of [focus.obsidian, focus.taskBg, focus.taskMuted]) expect(contrast(focus.taskTextLabel, surface), surface).toBeGreaterThanOrEqual(6);
    });
  }
  it("has no type size under 13 px, keeps the usual sizes otherwise, and leaves other pages at the usual sizes", () => {
    const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf("}", css.indexOf(`${selector} {`)));
    for (const [, rem] of rule("\n.reading").matchAll(/--(?:text|read)-[\w]+: ([\d.]+)rem/g)) expect(Number(rem) * 16).toBeGreaterThanOrEqual(13);
    expect(css).toContain("--text-xs: 0.75rem; --leading-xs: 1rem; --text-sm: 0.875rem; --leading-sm: 1.25rem; --text-base: 1rem; --leading-base: 1.5rem;");
  });
});
