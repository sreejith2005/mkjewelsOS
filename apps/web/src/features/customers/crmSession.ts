import { loadCustomerListFilters } from "./api";
import { onCrmSessionReset } from "./crmSessionReset";
import type { CustomerListFilterOptions } from "@jewelos/core";

/**
 * What the CRM remembers while the app is open, for the signed-in person only:
 * where a customer or interaction page was opened from (so Back returns there),
 * the view state of screens a person leaves and comes back to, and the
 * filter counts shared by the section bar, the Overview and the Client
 * database. Nothing here is written to storage, and all of it is forgotten
 * on sign-out (resetCrmSessionState, called by the auth provider).
 */

/** One step into a customer or interaction page: the CRM address it was opened from. */
export type CrmReturn = Readonly<{ from: string; to: string; label: string; scrollY: number }>;

let returns: CrmReturn[] = [];
const pendingScroll = new Map<string, number>();
const memory = new Map<string, unknown>();

/** Addresses the CRM may return to: only its own, never a query string or another origin. */
function isCrmPath(path: string): boolean {
  return /^\/crm(\/[A-Za-z0-9/_%.-]*)?$/.test(path);
}

/**
 * Record that `to` is being opened from the CRM page at `from`. The label
 * names that page on the Back button ("All clients", "MKC-100001").
 */
export function pushCrmReturn(from: string, to: string, label: string): void {
  if (!isCrmPath(from) || !isCrmPath(to) || from === to) return;
  const scrollY = typeof window === "undefined" ? 0 : window.scrollY;
  // Opening the same page again from the same place replaces the step.
  returns = [...returns.filter((step) => step.to !== to), { from, to, label, scrollY }].slice(-20);
  // Coming back, by our Back button or the browser's, puts the page where it was.
  pendingScroll.set(from, scrollY);
}

/**
 * Open a CRM page from another CRM page, remembering the way back. The new
 * history entry is marked with where it came from, so Back can use the
 * browser's own history (and the Android back button agrees with it).
 */
export function openFromCrm(navigate: (to: string) => void, to: string, label: string): void {
  if (typeof window === "undefined") { navigate(to); return; }
  const from = window.location.pathname;
  pushCrmReturn(from, to, label);
  navigate(to);
  if (window.location.pathname === to && from !== to) {
    const state: unknown = window.history.state;
    window.history.replaceState({ ...(state && typeof state === "object" ? state : {}), crmFrom: from }, "");
  }
}

/** Back from the page at `path`: to where it was opened from, else to `fallback`. */
export function goCrmBack(navigate: (to: string) => void, path: string, fallback: string): void {
  const step = crmReturnFor(path);
  if (!step) { navigate(fallback); return; }
  popCrmReturn(path);
  pendingScroll.set(step.from, step.scrollY);
  const state: unknown = typeof window === "undefined" ? null : window.history.state;
  // This entry was opened straight from step.from, so the entry before it is that page.
  if (state && typeof state === "object" && (state as { crmFrom?: unknown }).crmFrom === step.from) window.history.back();
  else navigate(step.from);
}

/** Where Back on the page at `path` goes, if that page was opened from inside the CRM. */
export function crmReturnFor(path: string): CrmReturn | null {
  for (let index = returns.length - 1; index >= 0; index -= 1) {
    if (returns[index]!.to === path) return returns[index]!;
  }
  return null;
}

/** Forget the step into `path` once it has been taken back. */
export function popCrmReturn(path: string): void {
  returns = returns.filter((step) => step.to !== path);
}

/** The window scroll to put back when the page at `path` is shown again. */
export function setPendingScroll(path: string, y: number): void { pendingScroll.set(path, y); }
export function takePendingScroll(path: string): number | null {
  const y = pendingScroll.get(path);
  pendingScroll.delete(path);
  return y ?? null;
}

/** A screen's remembered view state (not data about customers beyond codes and filter values). */
export function rememberView<T>(key: string, value: T): void { memory.set(key, value); }
export function recallView<T>(key: string): T | undefined { return memory.get(key) as T | undefined; }

/**
 * Filter counts by franchise ("all", "" or an id). Identical requests made
 * while one is in flight share it, and an answer is reused for a short while,
 * so the section bar and the Client database do not ask twice on one visit.
 */
const OPTIONS_FRESH_MS = 30_000;
const optionsCache = new Map<string, { at: number; promise: Promise<CustomerListFilterOptions> }>();
export function loadSharedListFilters(franchise: string, everyone = false): Promise<CustomerListFilterOptions> {
  const key = `${franchise || ""}${everyone ? "|everyone" : ""}`;
  const cached = optionsCache.get(key);
  if (cached && Date.now() - cached.at < OPTIONS_FRESH_MS) return cached.promise;
  const promise = everyone ? loadCustomerListFilters(franchise || "", "main", true) : loadCustomerListFilters(franchise || "");
  optionsCache.set(key, { at: Date.now(), promise });
  // A failed read is not reused: the next screen asks again.
  promise.catch(() => { if (optionsCache.get(key)?.promise === promise) optionsCache.delete(key); });
  return promise;
}
/** The same counts for the "Clients" button on every CRM page: kept for five minutes, or until a decision changes them. */
let waiting: { at: number; promise: Promise<CustomerListFilterOptions> } | null = null;
export function clientsWaiting(): Promise<CustomerListFilterOptions> {
  if (waiting && Date.now() - waiting.at < 300_000) return waiting.promise;
  const mine = waiting = { at: Date.now(), promise: loadSharedListFilters("all") };
  mine.promise.catch(() => { if (waiting === mine) waiting = null; });
  return mine.promise;
}
/** After a decision that changes the counts (a merge, a data review), read them again. */
export function invalidateSharedListFilters(): void { optionsCache.clear(); waiting = null; }

/** Forget everything above when the signed-in person changes or signs out. */
export function clearCrmSession(): void {
  returns = [];
  memory.clear();
  pendingScroll.clear();
  optionsCache.clear(); waiting = null;
}
onCrmSessionReset(clearCrmSession);
