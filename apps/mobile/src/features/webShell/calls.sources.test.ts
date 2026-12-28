import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CALLS_BRIDGE_VERSION } from "./webShellBridge";

// The release is built from android/ as it is in Git, without a prebuild: a change made only under src/ would not be in the app.
const source = fileURLToPath(new URL("./calls/", import.meta.url).href);
const android = fileURLToPath(new URL("../../../android/app/src/main/", import.meta.url).href);
const built = `${android}java/com/jewelos/mobile/calls/`;
const text = (path: string) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");

describe("the calls code that is built into the app", () => {
  it("is the code under src/features/webShell/calls (copy every changed .kt file to android/ too)", () => {
    const files = readdirSync(source).filter((name) => name.endsWith(".kt")).sort();
    expect(readdirSync(built).sort()).toEqual(files);
    for (const file of files) expect(text(built + file) === text(source + file), file).toBe(true);
  });
  it("says the same version as the bridge", () => {
    expect(text(`${source}CallSync.kt`)).toContain(`const val APP_VERSION = ${CALLS_BRIDGE_VERSION}\n`);
  });
  it("has every permission the calls plugin asks for", () => {
    const manifest = text(`${android}AndroidManifest.xml`);
    const plugin = text(fileURLToPath(new URL("../../../plugins/withCalls.js", import.meta.url).href));
    const permissions = [...(plugin.split("const PERMISSIONS = [")[1]?.split("];")[0] ?? "").matchAll(/'(android\.permission\.[A-Z_]+)'/g)].map((match) => match[1]!);
    expect(permissions.length).toBeGreaterThan(9);
    expect(permissions.filter((name) => !manifest.includes(`"${name}"`))).toEqual([]);
  });
});
