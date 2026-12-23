/**
 * A save refused because someone else changed the same record first (the version or revision the screen
 * holds is old). The server says PT409 since migration 0605: PostgREST answers 409 Conflict and, unlike the
 * 40001 used before, does not retry it forever. 40001 is still recognised for a server not yet updated.
 */
export const STALE_SAVE_CODES: readonly string[] = ["PT409", "40001"];

export function isStaleSaveError(error: unknown): boolean {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && STALE_SAVE_CODES.includes(code);
}
