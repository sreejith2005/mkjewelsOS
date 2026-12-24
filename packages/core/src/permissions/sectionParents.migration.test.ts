import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ALL_MENU_ITEMS, isImplementedPage } from "../roleMenu";
import { DEFAULT_SECTION_CONTROLS } from "../settings/sectionAvailability";
import { SECTION_PARENT } from "./catalog";
import { builtinAccessContext, getAccessibleMenu, isSectionDestination } from "./resolve";

// A section inside another one (SECTION_PARENT) must be the same on both sides: the database's module_enabled()
// closes it with its parent, and the menu and Developer Mode leave it out. The newest migration that redefines
// module_enabled() is the one in force.
const dir = fileURLToPath(new URL("../../../../supabase/migrations/", import.meta.url));
const latest = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort().reverse()
  .map((name) => readFileSync(dir + name, "utf8")).find((sql) => sql.includes("function public.module_enabled(")) ?? "";

describe("sections inside other sections", () => {
  it("match module_enabled() in the database", () => {
    const body = latest.slice(latest.indexOf("function public.module_enabled("));
    const pairs = Object.fromEntries([...body.slice(0, body.indexOf("$function$;")).matchAll(/when '([a-z_]+)' then '([a-z_]+)'/g)].map((match) => [match[1], match[2]]));
    expect(pairs).toEqual(SECTION_PARENT);
  });

  it("are no menu entry and no Developer Mode section, and their parent is", () => {
    for (const [child, parent] of Object.entries(SECTION_PARENT)) {
      expect(isSectionDestination(child as never), child).toBe(false);
      expect(isSectionDestination(parent as never), parent).toBe(true);
    }
  });

  it("give the menu and Developer Mode the same sections", () => {
    const owner = builtinAccessContext({ id: "owner", user_role: "super_admin" });
    const menu = getAccessibleMenu(owner, DEFAULT_SECTION_CONTROLS).map((item) => item.id);
    expect(menu).toEqual(ALL_MENU_ITEMS.filter((item) => isImplementedPage(item.id) && isSectionDestination(item.id)).map((item) => item.id));
    expect(menu).toContain("attendance");
    expect(menu).not.toContain("availability");
  });

  it("closes Availability's screens with Attendance", () => {
    const off = { ...DEFAULT_SECTION_CONTROLS, section_availability: { ...DEFAULT_SECTION_CONTROLS.section_availability, attendance: false } };
    const staff = builtinAccessContext({ id: "s", user_role: "staff" });
    expect(getAccessibleMenu(staff, off).map((item) => item.id)).not.toContain("attendance");
  });
});
