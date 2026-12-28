// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { build } from "vite";
import { expect, it } from "vitest";
import { slimRrulePlugin } from "./slimRrule";

const core = path.resolve(import.meta.dirname, "../../../packages/core");
const esm = path.join(path.dirname(createRequire(path.join(core, "package.json")).resolve("rrule")), "../esm");
const bundle = async (slim: boolean) => {
  const result = await build({ configFile: false, logLevel: "silent", plugins: slim ? [slimRrulePlugin()] : [], build: { write: false, minify: false, lib: { entry: path.join(esm, "index.js"), formats: ["es"] } } });
  const output = (Array.isArray(result) ? result[0]! : result) as { output: readonly { code?: string }[] };
  return output.output[0]!.code!;
};
const load = (code: string) => import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`) as Promise<{ rrulestr: (rule: string, options?: object) => { between: (from: Date, to: Date) => Date[]; toString: () => string } }>;

it("leaves out the sentences and expands rules as the full library does", async () => {
  // The app must not start using what the build leaves out.
  expect(readFileSync(path.join(core, "src/recurrence.ts"), "utf8")).not.toMatch(/\.toText\(|fromText|parseText/);
  const [fullCode, slimCode] = [await bundle(false), await bundle(true)];
  expect(fullCode).toContain("isFullyConvertible"); expect(slimCode.length).toBeLessThan(fullCode.length - 15_000);
  const [full, slim] = [await load(fullCode), await load(slimCode)];
  for (const rule of ["FREQ=DAILY;INTERVAL=3", "FREQ=WEEKLY;BYDAY=MO,TH;COUNT=20", "FREQ=MONTHLY;BYDAY=-1FR", "FREQ=MONTHLY;BYMONTHDAY=31", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29"]) {
    const dates = (library: typeof full) => library.rrulestr(`DTSTART:20260105T093000Z\nRRULE:${rule}`, { forceset: true }).between(new Date("2026-01-01T00:00:00Z"), new Date("2029-01-01T00:00:00Z")).map((date) => date.toISOString());
    expect(dates(slim).length).toBeGreaterThan(0); expect(dates(slim)).toEqual(dates(full));
  }
});
