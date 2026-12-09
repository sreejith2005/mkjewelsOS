/**
 * The web app deploys before a release's migrations are applied, so for a
 * while a new RPC can be missing on the server: PostgREST answers 404 with
 * code PGRST202. Home's newer reads fall back to the older contract in that
 * window instead of failing, and stop asking for the missing function until
 * the page is reloaded (2026-12-09).
 */
const missing = new Set<string>();

export function isMissingRpc(error: unknown): boolean {
  const value = error as { code?: unknown; status?: unknown } | null;
  return value?.code === "PGRST202" || value?.status === 404;
}

export const rpcKnownMissing = (name: string): boolean => missing.has(name);
export const markRpcMissing = (name: string): void => { missing.add(name); };
/** Tests only. */
export const resetMissingRpcsForTests = (): void => { missing.clear(); };
