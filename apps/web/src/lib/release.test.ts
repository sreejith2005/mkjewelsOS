// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: vi.fn() }));
import { isRunning, parseBuilds, releaseWaiting, targetBuild, type Releases } from "./release";

const old = { id: "old", at: "2026-12-26T10:00:00Z", entry: "/assets/old.js", css: ["/assets/a.css"] }; const next = { ...old, id: "new", entry: "/assets/new.js" };
const two: Releases = { everyone: old, newest: next, published: "old" };
const page = (build: typeof old) => { document.head.innerHTML = `<script type="module" src="${build.entry}"></script>${build.css.map((file) => `<link rel="stylesheet" href="${file}">`).join("")}`; };
afterEach(() => { document.head.innerHTML = ""; });

it("gives Super Admins the newest version and everyone else the published one", () => {
  page(old); expect([targetBuild(two, "super_admin"), targetBuild(two, "everyone"), targetBuild(two, null)]).toEqual([next, old, old]);
  // The sign-in page does not take the new version away from a Super Admin before they signed in; someone else signing in there goes back.
  page(next); expect(targetBuild(two, null)).toBeNull(); expect(targetBuild(two, "everyone")).toBe(old);
  expect(releaseWaiting(two)).toBe(true); expect(releaseWaiting({ ...two, everyone: next })).toBe(false);
});
it("knows the version by its script and its styles", () => { page(old); expect(isRunning(old)).toBe(true); expect(isRunning(next)).toBe(false); expect(isRunning({ ...old, css: ["/assets/b.css"] })).toBe(false); });
it("reads only a complete release file", () => { expect(parseBuilds({ builds: [old, { id: 1 }], default: "old" })?.builds).toEqual([old]); expect(parseBuilds({ builds: [], default: "old" })).toBeNull(); expect(parseBuilds("<!doctype html>")).toBeNull(); });
