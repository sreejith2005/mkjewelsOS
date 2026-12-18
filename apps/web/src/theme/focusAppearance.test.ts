// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyFocusAppearance, DEFAULT_FOCUS_APPEARANCE, FOCUS_ACCENTS, parseFocusAppearance } from "./focusAppearance";
import { topPerformers } from "@/features/home/focus/FocusHomeView";

describe("Focus appearance", () => {
  it("falls back to the defaults for missing or broken values", () => {
    expect(parseFocusAppearance(null)).toEqual(DEFAULT_FOCUS_APPEARANCE);
    expect(parseFocusAppearance("not json")).toEqual(DEFAULT_FOCUS_APPEARANCE);
    expect(parseFocusAppearance(JSON.stringify({ accent: "neon", frost: 400, sidebar: "sideways", reduceMotion: "yes" }))).toEqual({ accent: "berry", frost: 100, reduceMotion: false, sidebar: "open" });
    expect(parseFocusAppearance(JSON.stringify({ accent: "emerald", frost: 12.4, sidebar: "dock", reduceMotion: true }))).toEqual({ accent: "emerald", frost: 12, reduceMotion: true, sidebar: "dock" });
  });

  it("offers six accents, each with a swatch from the token file", () => {
    expect(FOCUS_ACCENTS.map((accent) => accent.id)).toEqual(["berry", "coral", "emerald", "sapphire", "amber", "violet"]);
    for (const accent of FOCUS_ACCENTS) expect(accent.swatch).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it("sets the attributes and variables the stylesheet reads", () => {
    const root = document.createElement("html");
    applyFocusAppearance({ accent: "violet", frost: 0, reduceMotion: true, sidebar: "open" }, root);
    expect(root.dataset.focusAccent).toBe("violet");
    expect(root.dataset.focusReduceMotion).toBe("true");
    expect(root.style.getPropertyValue("--focus-blur")).toBe("0.0px");
    applyFocusAppearance({ accent: "berry", frost: 100, reduceMotion: false, sidebar: "dock" }, root);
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
