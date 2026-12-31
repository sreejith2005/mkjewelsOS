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
  it("never makes the page wait for the network", () => {
    // Before app 8 a sign-in took the lock a round holds while it waits for the server, on the one queue all requests share.
    const sync = text(`${source}CallSync.kt`);
    expect(sync).toMatch(/fun forget\(context: Context\) = synchronized\(memory\)/);
    expect(sync.match(/synchronized\(lock\)/g)).toHaveLength(1);
    const module = text(`${source}CallsModule.kt`);
    expect(module).toContain('(if (kind in WORK) work else screen).execute');
    expect(module).toMatch(/WORK = setOf\([^)]*"calls\.pending"[^)]*"alerts\.register"/);
  });
  it("gives the after-call card its size after its content", () => {
    // Before app 9 the size came first; making a dialog's content sets it back, and only the title bar was left on the screen.
    const card = text(`${source}CallOverlay.kt`).split("class CallSheetActivity")[1]!;
    expect(card.indexOf("window.setLayout(")).toBeGreaterThan(card.indexOf("setContentView("));
    expect(card.match(/window\.setLayout\(/g)).toHaveLength(1);
  });
  it("lets the after-call card ask for the SIMs and say which app it is, or it takes no call by official number", () => {
    const overlay = text(`${source}CallOverlay.kt`);
    expect(overlay.split("private val ALLOWED = ")[1]?.split(")\n")[0]).toContain('"calls.sims"');
    expect(overlay).toContain("fun version(): Int = CallSync.APP_VERSION");
  });
  it("puts nothing about a call or a person into Call Diagnostics", () => {
    const health = text(`${source}CallHealth.kt`).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    for (const word of ["deviceId", "secret", "anonKey", "getString(\"number", "line1Number", "iccId", "imei", "serial"]) expect(health, word).not.toContain(word);
  });
  it("has every permission the calls plugin asks for", () => {
    const manifest = text(`${android}AndroidManifest.xml`);
    const plugin = text(fileURLToPath(new URL("../../../plugins/withCalls.js", import.meta.url).href));
    const permissions = [...(plugin.split("const PERMISSIONS = [")[1]?.split("];")[0] ?? "").matchAll(/'(android\.permission\.[A-Z_]+)'/g)].map((match) => match[1]!);
    expect(permissions.length).toBeGreaterThan(9);
    expect(permissions.filter((name) => !manifest.includes(`"${name}"`))).toEqual([]);
  });
});
