import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isStaleSaveError } from "./staleSave";

describe("stale saves", () => {
  it("knows the refusal by its code, old and new", () => {
    expect(isStaleSaveError({ code: "PT409", message: "Someone else changed these settings." })).toBe(true);
    expect(isStaleSaveError({ code: "40001" })).toBe(true);
    expect(isStaleSaveError({ code: "42501" })).toBe(false);
    expect(isStaleSaveError(null)).toBe(false);
    expect(isStaleSaveError(new Error("x"))).toBe(false);
  });

  // PostgREST 14 retries SQLSTATE 40001 without limit: one stale save kept production's processors at 95%
  // on 2026-12-23 (migration 0605). Refuse with PT409 instead.
  it("no migration after 0605 raises 40001 itself", () => {
    const dir = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url));
    const offenders = readdirSync(dir)
      .filter((name) => /^\d+_/.test(name) && Number(name.slice(0, name.indexOf("_"))) > 605)
      .filter((name) => /errcode\s*=\s*'40001'/i.test(readFileSync(dir + name, "utf8")));
    expect(offenders).toEqual([]);
  });
});
