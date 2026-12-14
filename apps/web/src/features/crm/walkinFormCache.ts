import { loadFormDynamicOptions } from "@/features/forms/api";
import { loadFormVersion } from "./api";

/**
 * The walk-in form and its answer lists, read once and kept for a few minutes (owner 2026-12-14: Open and
 * Continue must open at once). The walk-in page asks for them as it opens, so a visit then waits only for
 * its own entry. Kept in memory only; a failed read is not kept.
 */
type WalkinForm = readonly [Awaited<ReturnType<typeof loadFormVersion>>, Awaited<ReturnType<typeof loadFormDynamicOptions>>];

const FRESH_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; promise: Promise<WalkinForm> }>();

export function loadWalkinForm(templateId: string): Promise<WalkinForm> {
  const kept = cache.get(templateId);
  if (kept && Date.now() - kept.at < FRESH_MS) return kept.promise;
  const promise = Promise.all([loadFormVersion(templateId), loadFormDynamicOptions()] as const);
  cache.set(templateId, { at: Date.now(), promise });
  promise.catch(() => { if (cache.get(templateId)?.promise === promise) cache.delete(templateId); });
  return promise;
}

/** Start reading the walk-in form and its screen's code, ahead of a visit being opened. */
export function prefetchWalkinForm(templateId: string | null | undefined): void {
  if (templateId) loadWalkinForm(templateId).catch(() => undefined);
  import("./CrmWalkinVisit").catch(() => undefined);
}

/** Test hook. */
export function resetWalkinFormCache(): void { cache.clear(); }
