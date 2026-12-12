import { describe, expect, it } from "vitest";
import { CUSTOMER_PAGE_SECTIONS, customerPageLayout, customerPageMove } from "./view";

describe("customer page view", () => {
  it("shows every section in the default order when nothing is chosen", () => {
    expect(customerPageLayout(null).map((s) => s.key)).toEqual(CUSTOMER_PAGE_SECTIONS.map((s) => s.key));
    expect(customerPageLayout({}).every((s) => s.shown)).toBe(true);
  });

  it("keeps the person's order and hidden sections, ignores unknown keys and puts new sections in their default place", () => {
    const layout = customerPageLayout({ order: ["details", "nope", "family", "contact"], hidden: ["products"] });
    const keys = layout.map((s) => s.key);
    expect(keys.indexOf("details")).toBeLessThan(keys.indexOf("family"));
    expect(keys).not.toContain("nope");
    expect(keys).toHaveLength(CUSTOMER_PAGE_SECTIONS.length);
    expect(layout.find((s) => s.key === "products")?.shown).toBe(false);
  });

  it("moves a section up or down and stops at the ends", () => {
    expect(customerPageMove(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(customerPageMove(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  });
});
