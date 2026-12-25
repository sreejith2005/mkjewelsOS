import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PAGE_IDS } from "../roleMenu";
import { FEATURE_REGISTRY, featureAncestors, featureSection } from "./featureRegistry";

// The database keeps Developer Mode's parts too (feature_registry(), 0608) and the functions each part owns. The
// newest migration that redefines either is the one in force.
const dir = fileURLToPath(new URL("../../../../supabase/migrations/", import.meta.url));
const migrations = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort().map((name) => readFileSync(dir + name, "utf8"));
const latest = (marker: string) => [...migrations].reverse().find((sql) => sql.includes(marker)) ?? "";

describe("Developer Mode parts", () => {
  it("matches the database list, in order", () => {
    const sql = latest("create or replace function public.feature_registry()");
    const body = sql.slice(sql.indexOf("create or replace function public.feature_registry()"));
    const values = body.slice(body.indexOf("values"), body.indexOf("$$;"));
    const rows = [...values.matchAll(/\('([^']+)', '([^']+)'\)/g)].map((match) => [match[1], match[2]]);
    expect(rows).toEqual(FEATURE_REGISTRY.map((item) => [item.id, item.parent]));
  });

  it("has unique ids, known parents and a section at the top of each", () => {
    const ids = FEATURE_REGISTRY.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of FEATURE_REGISTRY) {
      expect(ids.includes(item.parent) || (PAGE_IDS as readonly string[]).includes(item.parent), item.id).toBe(true);
      expect(featureAncestors(item.id).length).toBeLessThan(8);
      expect(PAGE_IDS as readonly string[]).toContain(featureSection(item.id));
      expect(item.id.startsWith(`${featureSection(item.id)}.`), item.id).toBe(true);
    }
  });

  it("never lets the owner switch off their own way back", () => {
    for (const locked of ["settings.permissions", "settings.developer", "settings.account", "settings.security", "settings.preferences"]) {
      expect(FEATURE_REGISTRY.some((item) => item.id === locked)).toBe(false);
    }
  });

  it("marks as server-checked exactly the parts whose functions the database checks", () => {
    const sql = latest("feature_gated_functions");
    const gated = new Set<string>();
    for (const [, kind, , part] of sql.matchAll(/\('(crm|calls|plain)', '([a-z0-9_]+)', '([a-z0-9_.-]+)'\)/g)) {
      if (kind === "crm") { gated.add(`crm.v1.${part}`); gated.add(`crm.v2.${part}`); } else gated.add(part!);
    }
    // Functions written since 0608 check their part themselves.
    for (const sql of migrations) for (const [, part] of sql.matchAll(/assert_feature_enabled\('([a-z0-9_.-]+)'\)/g)) gated.add(part!);
    const server = FEATURE_REGISTRY.filter((item) => item.server).map((item) => item.id);
    for (const id of gated) expect(server, id).toContain(id);
    for (const id of server) {
      const covered = gated.has(id) || [...gated].some((child) => featureAncestors(child).includes(id));
      expect(covered, id).toBe(true);
    }
  });
});
