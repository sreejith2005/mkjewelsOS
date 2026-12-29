import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

/**
 * One step back, everywhere (owner request 2026-12-23).
 *
 * The browser's history is the single record of where a person has been, so
 * the browser's Back button, the phone's Back gesture (the Android app's
 * WebView walks the same history) and the app's own Back links all agree.
 * Besides pages, two kinds of steps are written into it:
 *
 *   - a layer: anything that opens over a page and closes again: a dialog, a
 *     side sheet, a drawer, a record opened inside a page. Back closes it.
 *   - a tab: switching between the views of one page. Back shows the view
 *     that was shown before.
 *
 * Each entry this app writes carries, beside whatever a page keeps there:
 *   jewelosIdx     how many steps into the app this entry is (0: first page)
 *   jewelosLayers  the layers open on this entry, oldest first
 *   jewelosFrom    the address of the page this one was opened from
 *   jewelosTabs    the view each tab group showed on this entry
 */

type EntryState = Record<string, unknown> & {
  jewelosIdx?: number;
  jewelosLayers?: number[];
  jewelosTabs?: Record<string, string>;
  jewelosFrom?: string;
};

export function entryState(): EntryState {
  if (typeof window === "undefined") return {};
  const state: unknown = window.history.state;
  return state && typeof state === "object" && !Array.isArray(state) ? state as EntryState : {};
}

const idxOf = (state: EntryState): number => typeof state.jewelosIdx === "number" && Number.isFinite(state.jewelosIdx) ? state.jewelosIdx : 0;
const layersOf = (state: EntryState): number[] => Array.isArray(state.jewelosLayers) ? state.jewelosLayers.filter((id): id is number => typeof id === "number") : [];
const tabsOf = (state: EntryState): Record<string, string> => {
  const tabs = state.jewelosTabs;
  if (!tabs || typeof tabs !== "object" || Array.isArray(tabs)) return {};
  return Object.fromEntries(Object.entries(tabs).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
};

/** True while a layer runs its close because Back was pressed. */
let closingByBack = false;

/** True when Back stays inside the app (an earlier step of this visit exists). */
export function canStepBack(): boolean {
  return idxOf(entryState()) > 0;
}

/** The page before this one, by its address; undefined for the first page of a visit. */
export function pageBefore(): string | undefined {
  const state = entryState();
  return idxOf(state) > 0 ? state.jewelosFrom : undefined;
}

/** A Back link: one step back while that stays inside the app, else `fallback` (the page it names). */
export function stepBackOr(fallback: () => void): void {
  if (canStepBack()) window.history.back();
  else fallback();
}

/** How far down each page of this visit was when another was opened from it, by its step. */
const leftAt = new Map<number, Readonly<{ path: string; y: number }>>();
/** Coming back to a page: where it was left; null when it is opened anew. */
export function scrollLeftHere(): number | null {
  const left = leftAt.get(idxOf(entryState()));
  return left && left.path === window.location.pathname ? left.y : null;
}

/**
 * Open another page. A page opened from inside a layer takes that layer's
 * place in the history, so Back from it returns to the page under the layer
 * (the layer itself cannot be shown again: it closed when the page changed).
 */
export function pushPage(url: string): void {
  const state = entryState();
  const jewelosFrom = window.location.pathname;
  const step = idxOf(state) - layersOf(state).length;
  for (const later of leftAt.keys()) if (later > step) leftAt.delete(later);
  leftAt.set(step, { path: jewelosFrom, y: window.scrollY });
  // Also while a layer is being closed by Back: a popup whose closing changes the address (a form opened by
  // its address) must not add a step in front of the one Back just left, or Back would lead in a circle.
  if (layersOf(state).length || closingByBack) window.history.replaceState({ jewelosIdx: idxOf(state), jewelosFrom }, "", url);
  else window.history.pushState({ jewelosIdx: idxOf(state) + 1, jewelosFrom }, "", url);
}

/** Change the address of this step only (a redirect, a filter written into the address). */
export function replaceUrl(url: string): void {
  window.history.replaceState(entryState(), "", url);
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

let nextLayerId = 1;
/** Where each open layer's own entry sits. */
const layerIdx = new Map<number, number>();
/** Layers closed by the page whose entries are still in the history. */
const closing = new Set<number>();
/** Steps waiting until the history has been walked back for closed layers. */
let waiting: Array<() => void> = [];
let walking = false;
let walkScheduled = false;
/** The address when a closed layer's steps were walked back: what the page shows now. */
let walkUrl: string | null = null;

function runWaiting(): void {
  const steps = waiting;
  waiting = [];
  for (const step of steps) step();
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (!walking) return;
    walking = false;
    // A page may change its address while a layer is open (a list chosen in Dropdown Master): the
    // entry under the layer takes the address the page has now, not the one it had before.
    if (walkUrl !== null && walkUrl !== window.location.href) window.history.replaceState(window.history.state, "", walkUrl);
    walkUrl = null;
    runWaiting();
  });
}

/** Walk back past every layer closed by the page, once, after the current render. */
function scheduleWalk(): void {
  if (walkScheduled) return;
  walkScheduled = true;
  queueMicrotask(() => {
    walkScheduled = false;
    const state = entryState();
    const open = layersOf(state);
    const first = open.findIndex((id) => closing.has(id));
    const lowest = first < 0 ? undefined : layerIdx.get(open[first]!);
    for (const id of closing) layerIdx.delete(id);
    closing.clear();
    if (lowest === undefined) { runWaiting(); return; }
    const steps = idxOf(state) - lowest + 1;
    if (steps < 1) { runWaiting(); return; }
    walking = true;
    walkUrl = window.location.href;
    window.history.go(-steps);
  });
}

/** Run now, or once a pending walk back has finished (so a new step is not undone by it). */
function whenSettled(step: () => void): void {
  if (walking || walkScheduled || closing.size) waiting.push(step);
  else step();
}

type LayerHandle = { id: number; inHistory: boolean; released: boolean; onBack: () => void; dispose: () => void };

/** Back past this layer's entry (by the browser, the phone or a Back link) closes it. */
function listen(handle: LayerHandle): void {
  const onPop = () => {
    if (!handle.inHistory || walking) return;
    if (layersOf(entryState()).includes(handle.id)) return;
    handle.inHistory = false;
    layerIdx.delete(handle.id);
    closingByBack = true;
    try { handle.onBack(); } finally { closingByBack = false; }
  };
  window.addEventListener("popstate", onPop);
  handle.dispose = () => window.removeEventListener("popstate", onPop);
}

/** Layers opened in the same render, written into the history together. */
let opening: LayerHandle[] = [];

function writeOpening(): void {
  // Effects run children first: a dialog inside a sheet registers before the sheet. Writing them in
  // reverse puts the outer one under the inner one, so Back closes the inner one first.
  const batch = opening.reverse();
  opening = [];
  for (const handle of batch) {
    if (handle.released) continue;
    const state = entryState();
    const idx = idxOf(state) + 1;
    try {
      window.history.pushState({ ...state, jewelosIdx: idx, jewelosLayers: [...layersOf(state), handle.id] }, "");
      layerIdx.set(handle.id, idx);
      handle.inHistory = true;
    } catch { /* No history (a sandboxed frame): the layer still closes by its own controls. */ }
  }
}

function openLayer(onBack: () => void): LayerHandle {
  const handle: LayerHandle = { id: nextLayerId++, inHistory: false, released: false, onBack, dispose: () => undefined };
  opening.push(handle);
  if (opening.length === 1) queueMicrotask(() => whenSettled(writeOpening));
  listen(handle);
  return handle;
}

function releaseLayer(handle: LayerHandle): void {
  handle.released = true;
  handle.dispose();
  if (!handle.inHistory) return;
  handle.inHistory = false;
  closing.add(handle.id);
  scheduleWalk();
}

/**
 * While the calling component is shown, Back (browser, phone, the app's Back
 * links) runs `onBack` instead of leaving the page. Closing it any other way
 * (its own Close button, Escape, a click outside) takes its step back out of
 * the history, so the next Back goes one step further, never two.
 *
 * `enabled` false: the component is shown but is not a step (an inline
 * version on a wide screen, a gate that must not be dismissed).
 */
export function useBackLayer(onBack: () => void, enabled = true): void {
  const latest = useRef(onBack);
  latest.current = onBack;
  const handle = useRef<LayerHandle | null>(null);
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    const current = handle.current;
    if (current?.released && closing.has(current.id)) {
      // Shown again straight after a release in the same render (React's development double run): keep the step.
      closing.delete(current.id);
      current.released = false;
      current.inHistory = true;
      listen(current);
    } else {
      handle.current = openLayer(() => latest.current());
    }
    return () => { if (handle.current) releaseLayer(handle.current); };
  }, [enabled]);
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

/** The view a tab group showed on the current entry, if this entry recorded one. */
export function tabOnEntry(group: string): string | undefined {
  return tabsOf(entryState())[group];
}

/** Record a switch from one view to another as one step. */
export function stepTab(group: string, from: string, to: string): void {
  // After the current event: a popup closed by the same tap (a phone's "More" sheet) leaves the history first,
  // so the switch is recorded on the page, not on the popup's step that is about to go.
  queueMicrotask(() => whenSettled(() => {
    const state = entryState();
    const tabs = tabsOf(state);
    if (tabs[group] !== from) window.history.replaceState({ ...state, jewelosTabs: { ...tabs, [group]: from } }, "");
    window.history.pushState({ ...state, jewelosIdx: idxOf(state) + 1, jewelosTabs: { ...tabs, [group]: to } }, "");
  }));
}

/**
 * A page's views as steps. Returns the function to switch view with: it
 * records the switch, so Back shows the previous view again, and coming back
 * to this page later shows the view it was left on.
 *
 * `group` names the tab group (unique within a page); `allowed` says which
 * views may be restored (a view the person can no longer open is ignored).
 */
export function useBackTab<T extends string>(group: string | undefined, value: T, setValue: (next: T) => void, allowed: readonly T[]): (next: T) => void {
  const latest = useRef({ value, setValue, allowed });
  latest.current = { value, setValue, allowed };
  const restore = useCallback(() => {
    if (!group) return;
    const recorded = tabOnEntry(group);
    const { value: shown, setValue: set, allowed: views } = latest.current;
    if (recorded === undefined || recorded === shown) return;
    const match = views.find((view) => view === recorded);
    if (match !== undefined) set(match);
  }, [group]);
  // Before the first paint, so returning to a page does not flash its first view.
  useLayoutEffect(() => { restore(); }, [restore]);
  useEffect(() => {
    if (!group) return undefined;
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [group, restore]);
  return useCallback((next: T) => {
    const { value: shown, setValue: set } = latest.current;
    if (next === shown) return;
    if (group && typeof window !== "undefined") stepTab(group, shown, next);
    set(next);
  }, [group]);
}

/** Test support: forget every layer and pending walk. */
export function resetBackStackForTests(): void {
  opening = [];
  layerIdx.clear();
  closing.clear();
  waiting = [];
  walking = false;
  walkScheduled = false;
  walkUrl = null;
}
