import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const functions = fileURLToPath(new URL("../../../supabase/functions/", import.meta.url));
const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

/**
 * Edge Functions import shared files of this package directly. Their bundler needs the full file name ("./paths.ts");
 * the web build does not, so a missing ending passes everything else and only fails when the owner deploys
 * (ask-kiara, 2026-12-24).
 */
it("every file an Edge Function loads is imported by its full name", () => {
  const broken: string[] = [];
  const names = readdirSync(functions).filter((name) => isFile(join(functions, name, "index.ts")));
  expect(names).toContain("ask-kiara");
  for (const name of names) {
    const config = join(functions, name, "deno.json");
    const aliases: Record<string, string> = isFile(config) ? JSON.parse(readFileSync(config, "utf8")).imports ?? {} : {};
    const seen = new Set<string>();
    const queue = [join(functions, name, "index.ts")];
    for (let file = queue.pop(); file; file = queue.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      for (const match of readFileSync(file, "utf8").matchAll(/^\s*(?:import|export)\s(?:[^;"']*?\bfrom\s*)?["']([^"']+)["']/gm)) {
        const asked = match[1]!;
        const target = asked.startsWith(".") ? normalize(join(dirname(file), asked)) : aliases[asked]?.startsWith(".") ? normalize(join(dirname(config), aliases[asked]!)) : null;
        if (!target) continue;
        if (isFile(target)) queue.push(target); else broken.push(`${name}: ${file.split(/[\\/]/).slice(-2).join("/")} imports "${asked}"`);
      }
    }
  }
  expect([...new Set(broken)]).toEqual([]);
});
