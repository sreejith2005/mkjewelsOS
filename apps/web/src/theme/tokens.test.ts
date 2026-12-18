import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { focusThemes } from "@jewelos/ui-tokens";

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
