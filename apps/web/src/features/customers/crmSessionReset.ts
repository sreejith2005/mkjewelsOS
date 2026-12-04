/**
 * The sign-out hook of the CRM's in-memory state. Kept free of imports so the
 * auth provider can call it without pulling the CRM into the startup bundle;
 * CRM modules register what they hold when they load.
 */
const resetHooks = new Set<() => void>();

/** Lets a CRM module register module state of its own to clear on sign-out. */
export function onCrmSessionReset(reset: () => void): void { resetHooks.add(reset); }

/** Forget the CRM's remembered state: the signed-in person changed or signed out. */
export function resetCrmSessionState(): void {
  for (const reset of resetHooks) reset();
}
