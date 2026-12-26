import { useSyncExternalStore } from "react";
import { getSupabase } from "@jewelos/api-client/client";

/**
 * Which version of JewelOS this device runs (owner 2026-12-26, migration 0649). The site carries the version everyone has
 * and, until it is published, a newer one that only Super Admins see (build/release.mjs writes /release.json). The choice is
 * kept on the device and read by index.html. This decides what is shown, never what anyone may do: the server checks that.
 */
export type WebBuild = Readonly<{ id: string; at: string; entry: string; css: readonly string[] }>;
export type Releases = Readonly<{ /** The version for everyone. */ everyone: WebBuild; newest: WebBuild; published: string | null }>;
const KEY = "jewelos-release";
const TRIED = "jewelos-release-tried";

const text = (value: unknown): value is string => typeof value === "string" && value !== "";
export function parseBuilds(value: unknown): Readonly<{ builds: readonly WebBuild[]; start: string }> | null {
  const file = value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
  const builds = (Array.isArray(file.builds) ? file.builds as Record<string, unknown>[] : []).flatMap((row) =>
    text(row.id) && text(row.at) && text(row.entry) ? [{ id: row.id, at: row.at, entry: row.entry, css: Array.isArray(row.css) ? row.css.filter(text) : [] }] : []);
  return builds.length && text(file.default) ? { builds, start: file.default } : null;
}

/** /release.json and what is published; null where the site has only one version (local, preview, before 0649) or it cannot be read now. */
export async function readReleases(): Promise<Releases | null> {
  const response = await fetch(`/release.json?at=${Date.now()}`, { cache: "no-store", headers: { Accept: "application/json" } });
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json")) return null;
  const file = parseBuilds(await response.json());
  const newest = file && [...file.builds].sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  if (!file || !newest) return null;
  const { data, error } = await getSupabase().rpc("web_release_published");
  if (error && error.code !== "PGRST202") throw error;
  const everyone = file.builds.find((build) => build.id === data) ?? file.builds.find((build) => build.id === file.start) ?? newest;
  return { everyone, newest, published: data ?? null };
}

/** This page was started by this version. */
export function isRunning(build: WebBuild): boolean {
  const has = (selector: string, name: string, file: string) => [...document.querySelectorAll(selector)].some((node) => node.getAttribute(name) === file);
  return has('script[type="module"][src]', "src", build.entry) && build.css.every((file) => has('link[rel="stylesheet"]', "href", file));
}

/** Keeps the choice for the next start. False when this browser keeps nothing: then it stays with everyone's version. */
export function chooseBuild(build: WebBuild): boolean {
  try { window.localStorage.setItem(KEY, build.id); return window.localStorage.getItem(KEY) === build.id; } catch { return false; }
}
/** Once per version and tab a page may switch by itself, so a version that does not start never reloads for ever. */
export function firstTry(build: WebBuild): boolean {
  try { if (window.sessionStorage.getItem(TRIED) === build.id) return false; window.sessionStorage.setItem(TRIED, build.id); return true; } catch { return false; }
}

export type Audience = "super_admin" | "everyone" | null;
type State = Readonly<{ audience: Audience; /** A version Super Admins see and nobody else yet. */ waiting: boolean }>;
let state: State = { audience: null, waiting: false };
const listeners = new Set<() => void>();
function set(change: Partial<State>) { state = { ...state, ...change }; listeners.forEach((listener) => listener()); }
export const setReleaseAudience = (audience: Audience) => { if (audience !== state.audience) set({ audience }); };
export const setReleaseWaiting = (waiting: boolean) => { if (waiting !== state.waiting) set({ waiting }); };
export const useReleaseState = (): State => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => state);

/** The version this person should run; null leaves the page as it is (nobody signed in yet, on a version the site still has). */
export function targetBuild(releases: Releases, audience: Audience): WebBuild | null {
  if (audience === "super_admin") return releases.newest;
  if (audience === null && isRunning(releases.newest)) return null;
  return releases.everyone;
}
export const releaseWaiting = (releases: Releases): boolean => releases.newest.id !== releases.everyone.id;
