import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const root = join(__dirname, "..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

it("every new step goes through lib/backStack, so Back stays one step (docs/DESIGN_SYSTEM.md)", () => {
  const offenders = files(root)
    .filter((path) => !path.endsWith(join("lib", "backStack.ts")))
    .filter((path) => {
      const text = readFileSync(path, "utf8");
      return /history\.pushState\(/.test(text) || /history\.replaceState\(\{\}/.test(text);
    })
    .map((path) => relative(root, path));
  expect(offenders).toEqual([]);
});
