import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Supabase keeps one row per migration number: two files with the same number means one of them is
// never applied (0603 was taken twice on 2026-12-23). Number a new migration after the highest on main.
describe("supabase migrations", () => {
  const files = readdirSync(fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url))).filter((name) => name.endsWith(".sql"));

  it("each number is used once", () => {
    const seen = new Map<string, string[]>();
    for (const file of files) {
      const number = /^(\d+)_/.exec(file)?.[1] ?? file;
      seen.set(number, [...(seen.get(number) ?? []), file]);
    }
    expect([...seen.values()].filter((names) => names.length > 1)).toEqual([]);
  });
});
