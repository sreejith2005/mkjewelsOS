import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  newerCompanyInterfaceSetting,
  previewAllowed,
  resolveCompanyInterface,
  type CompanyInterface,
  type CompanyInterfaceSetting,
  type InterfacePreview,
} from "@jewelos/core";
import { focusThemes } from "@jewelos/ui-tokens";
import { readCompanyInterface } from "@jewelos/data/settings/companyInterface";
import { useOptionalAuth } from "@/auth/AuthContext";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { useTheme } from "./ThemeContext";
import { applyFocusAppearance } from "./focusAppearance";

/**
 * Which presentation this device draws: Classic or Focus.
 *
 * One provider, above the shell, for the whole authenticated app. It reads the
 * company choice with the signed-in session, follows the `settings` realtime
 * topic (and focus / online / visibility through the shared hook), and sets
 * `<html data-interface>` so the scoped tokens in index.css apply everywhere,
 * menus, toasts and portals included. Nothing is mounted twice: the router,
 * session, data and page state stay where they are when the interface changes.
 *
 * Rules (docs/DESIGN_SYSTEM.md, "Company interface"):
 * - Before sign-in, or without a readable setting, Classic.
 * - A transient read failure keeps the last valid choice for the same session
 *   and retries with bounded backoff; an authorization failure fails closed
 *   (Classic); a server without the setting is Classic for the session.
 * - A preview is session-only and counts only for the verified Super Admin who
 *   started it, in the same tenant. It is cleared on sign-out, a user or tenant
 *   change and loss of the role.
 * - A change from elsewhere waits while someone is typing, in a dialog, saving
 *   or recording, with a short notice; it is never forced.
 * - If Focus cannot load on this device, the device shows Classic for that
 *   revision only. Nobody else is affected.
 */

export type InterfaceReadState = "idle" | "loading" | "ready" | "unavailable" | "denied" | "retrying";

export type InterfaceContextValue = Readonly<{
  /** What the device draws now. */
  applied: CompanyInterface;
  /** What the device should draw once it is safe to switch. */
  target: CompanyInterface;
  /** True while a change from elsewhere waits for the person to finish. */
  switchPending: boolean;
  /** The server-confirmed company choice; null until read (Classic meanwhile). */
  setting: CompanyInterfaceSetting | null;
  readState: InterfaceReadState;
  /** True while the first read after sign-in is still running (bounded). */
  bootstrapping: boolean;
  previewing: boolean;
  /** Focus failed to load here for the current revision; Classic is shown instead. */
  recovered: boolean;
  /** The verified Super Admin (assigned role), who alone sees the company controls. */
  canManage: boolean;
  startPreview: (next: CompanyInterface) => Promise<void>;
  exitPreview: () => void;
  applyNow: () => void;
  /** Resolves only with the server-confirmed choice. */
  publish: (next: CompanyInterface, requestKey: string) => Promise<CompanyInterfaceSetting>;
  refresh: () => Promise<void>;
  /** Called by the Focus boundary when Focus code cannot load or render. */
  reportFocusFailure: () => void;
}>;

const InterfaceContext = createContext<InterfaceContextValue | null>(null);

const PREVIEW_KEY = "jewelos-interface-preview";
const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000] as const;
const FOCUS_LOAD_TIMEOUT_MS = 10_000;

/** The browser bar follows Focus' header (paper in light, graphite in dark). */
const FOCUS_BAR_COLOURS = { light: focusThemes.light.charcoal, dark: focusThemes.dark.obsidian } as const;

// Focus-only code that must be downloaded before Focus replaces Classic on
// screen, so the switch never shows a blank page. Registered by App.
const focusPreloads = new Set<() => Promise<void>>();
export function registerFocusPreload(preload: () => Promise<void>): () => void {
  focusPreloads.add(preload);
  return () => focusPreloads.delete(preload);
}

/** Loads every registered Focus chunk; rejects on the first failure or after a timeout. */
export async function preloadFocus(preloads: Iterable<() => Promise<void>> = focusPreloads, timeoutMs = FOCUS_LOAD_TIMEOUT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Focus took too long to load")), timeoutMs); });
  try {
    await Promise.race([Promise.all([...preloads].map((preload) => preload())), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function readStoredPreview(): InterfacePreview | null {
  try {
    const raw = window.sessionStorage.getItem(PREVIEW_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<InterfacePreview>;
    if ((value.interface === "classic" || value.interface === "focus") && typeof value.userId === "string" && typeof value.tenantId === "string") {
      return { interface: value.interface, userId: value.userId, tenantId: value.tenantId };
    }
  } catch { /* unreadable or blocked storage: no preview */ }
  return null;
}

function storePreview(preview: InterfacePreview | null) {
  try {
    if (preview) window.sessionStorage.setItem(PREVIEW_KEY, JSON.stringify(preview));
    else window.sessionStorage.removeItem(PREVIEW_KEY);
  } catch { /* the preview still works for this page; it just will not survive a reload */ }
}

/**
 * True when changing the presentation now would interrupt someone: typing in a
 * field, inside an open dialog, saving, or recording.
 */
export function isUnsafeToSwitch(doc: Document = document): boolean {
  const active = doc.activeElement;
  if (active instanceof HTMLElement && (active.isContentEditable || active.matches("input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select"))) return true;
  if (doc.querySelector('[role="dialog"][aria-modal="true"], [aria-busy="true"], [data-recording-active="true"]')) return true;
  return false;
}

export function InterfaceProvider({ children, enabled = true }: { children: ReactNode; /** False on screens that must stay neutral (password reset). */ enabled?: boolean }) {
  const auth = useOptionalAuth();
  const { setBrowserBarOverride, theme } = useTheme();
  const profile = enabled && auth?.status === "authenticated" ? auth.profile : null;
  const access = auth?.status === "authenticated" ? auth.access : null;
  const userId = profile?.id ?? null;
  const tenantId = profile?.tenant_id ?? null;
  // The assigned role, never dashboard authority (profile.user_role is effective).
  const isSuperAdmin = access?.baseRole === "super_admin";
  const identity = useMemo(() => (userId && tenantId ? { userId, tenantId, isSuperAdmin } : null), [userId, tenantId, isSuperAdmin]);
  const identityKey = identity ? `${identity.userId}|${identity.tenantId}` : null;

  const [setting, setSetting] = useState<CompanyInterfaceSetting | null>(null);
  const [readState, setReadState] = useState<InterfaceReadState>("idle");
  const [preview, setPreview] = useState<InterfacePreview | null>(readStoredPreview);
  const [focusFailedRevision, setFocusFailedRevision] = useState<number | null>(null);
  const [applied, setApplied] = useState<CompanyInterface>("classic");
  const [switchPending, setSwitchPending] = useState(false);

  const requestSeq = useRef(0);
  const retryAttempt = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unavailable = useRef(false);
  const identityRef = useRef(identityKey);
  identityRef.current = identityKey;

  // A new person or tenant starts from Classic with nothing carried over.
  useEffect(() => {
    requestSeq.current += 1;
    retryAttempt.current = 0;
    unavailable.current = false;
    if (retryTimer.current) clearTimeout(retryTimer.current);
    setSetting(null);
    setFocusFailedRevision(null);
    setReadState(identityKey ? "loading" : "idle");
  }, [identityKey]);

  // Sign-out, a different person or tenant, or losing the role ends a preview.
  // While the session is still loading nothing is decided, so a reload keeps it.
  const signedOut = auth?.status === "signed_out" || auth?.status === "incomplete" || auth?.status === "blocked";
  const roleKnown = identity !== null && access !== null;
  useEffect(() => {
    if (!preview) return;
    if (signedOut || (roleKnown && !previewAllowed(preview, identity))) {
      storePreview(null);
      setPreview(null);
    }
  }, [identity, preview, roleKnown, signedOut]);

  // The first read after sign-in is short; the shell waits for it (up to a
  // limit) so people do not see one interface replaced by the other.
  const [bootstrapTimedOut, setBootstrapTimedOut] = useState(false);
  useEffect(() => {
    setBootstrapTimedOut(false);
    if (!identityKey) return;
    const timer = window.setTimeout(() => setBootstrapTimedOut(true), 1_500);
    return () => window.clearTimeout(timer);
  }, [identityKey]);

  const load = useCallback(async () => {
    const forIdentity = identityRef.current;
    if (!forIdentity || unavailable.current) return;
    const seq = ++requestSeq.current;
    try {
      const result = await readCompanyInterface();
      // A late answer for an earlier request or another person is ignored.
      if (seq !== requestSeq.current || identityRef.current !== forIdentity) return;
      retryAttempt.current = 0;
      if (result.status === "ok") {
        setSetting((current) => newerCompanyInterfaceSetting(current, result.setting));
        setReadState("ready");
      } else if (result.status === "unavailable") {
        unavailable.current = true;
        setSetting(null);
        setReadState("unavailable");
      } else {
        setSetting(null);
        setReadState("denied");
      }
    } catch {
      if (seq !== requestSeq.current || identityRef.current !== forIdentity) return;
      // Keep the last valid choice for this session and try again later.
      const delay = RETRY_DELAYS_MS[Math.min(retryAttempt.current, RETRY_DELAYS_MS.length - 1)];
      retryAttempt.current += 1;
      setReadState("retrying");
      if (retryTimer.current) clearTimeout(retryTimer.current);
      if (retryAttempt.current <= RETRY_DELAYS_MS.length) retryTimer.current = setTimeout(() => { void load(); }, delay);
    }
  }, []);

  useEffect(() => {
    if (identityKey) void load();
    return () => { if (retryTimer.current) clearTimeout(retryTimer.current); };
  }, [identityKey, load]);

  // The settings topic arrives for every active member of the tenant; the hook
  // also asks again on focus, reconnect and return to the tab, and coalesces bursts.
  useTenantRealtimeRefresh({ tenantId, topics: ["settings"], refresh: load });

  const resolution = resolveCompanyInterface({ setting, identity, preview, focusFailedRevision });
  const target = resolution.resolved;

  const forceRef = useRef(false);
  const reportFocusFailure = useCallback(() => {
    // Recovery never waits for a safe moment: the Focus view is already gone.
    forceRef.current = true;
    setFocusFailedRevision(setting?.revision ?? 0);
  }, [setting?.revision]);

  // Moves to the target once its code is ready. Focus code is downloaded first;
  // if it cannot load, this device stays on Classic for this revision.
  const switchTo = useCallback(async (next: CompanyInterface) => {
    if (next === "focus") {
      try { await preloadFocus(); }
      catch { setFocusFailedRevision(setting?.revision ?? 0); return; }
    }
    setSwitchPending(false);
    setApplied(next);
  }, [setting?.revision]);

  useEffect(() => {
    if (target === applied) { setSwitchPending(false); return; }
    // Signing out or in always lands on the right interface at once: nothing is being edited yet.
    if (!identity) { setApplied("classic"); setSwitchPending(false); return; }
    if (forceRef.current || !isUnsafeToSwitch()) {
      forceRef.current = false;
      void switchTo(target);
      return;
    }
    setSwitchPending(true);
    const check = () => { if (!isUnsafeToSwitch()) void switchTo(target); };
    const timer = window.setInterval(check, 1_500);
    document.addEventListener("focusout", check);
    return () => { window.clearInterval(timer); document.removeEventListener("focusout", check); };
  }, [applied, identity, switchTo, target]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (applied === "focus") root.dataset.interface = "focus";
    else delete root.dataset.interface;
  }, [applied]);
  useEffect(() => () => { delete document.documentElement.dataset.interface; }, []);
  // Each person's Focus accent, frost and motion choices for this device (no effect in Classic).
  useEffect(() => { applyFocusAppearance(); }, []);

  useEffect(() => {
    setBrowserBarOverride(applied === "focus" ? FOCUS_BAR_COLOURS : null);
  }, [applied, setBrowserBarOverride, theme]);

  const startPreview = useCallback(async (next: CompanyInterface) => {
    if (!identity?.isSuperAdmin) return;
    const value = { interface: next, userId: identity.userId, tenantId: identity.tenantId };
    storePreview(value);
    forceRef.current = true;
    setFocusFailedRevision(null);
    setPreview(value);
  }, [identity]);

  const exitPreview = useCallback(() => {
    storePreview(null);
    forceRef.current = true;
    setPreview(null);
  }, []);

  const applyNow = useCallback(() => { void switchTo(target); }, [switchTo, target]);

  const publish = useCallback(async (next: CompanyInterface, requestKey: string) => {
    const { publishCompanyInterface } = await import("@jewelos/data/settings/companyInterfacePublish");
    const confirmed = await publishCompanyInterface(next, setting?.revision ?? 0, requestKey);
    setSetting((current) => newerCompanyInterfaceSetting(current, confirmed));
    setReadState("ready");
    // The Super Admin made the change here: show it now and end any preview.
    storePreview(null);
    forceRef.current = true;
    setFocusFailedRevision(null);
    setPreview(null);
    return confirmed;
  }, [setting?.revision]);

  const value = useMemo<InterfaceContextValue>(() => ({
    applied, target, switchPending, setting, readState, bootstrapping: readState === "loading" && !bootstrapTimedOut,
    previewing: resolution.previewing, recovered: resolution.recovered, canManage: Boolean(identity?.isSuperAdmin),
    startPreview, exitPreview, applyNow, publish, refresh: load, reportFocusFailure,
  }), [applied, target, switchPending, setting, readState, bootstrapTimedOut, resolution.previewing, resolution.recovered, identity?.isSuperAdmin, startPreview, exitPreview, applyNow, publish, load, reportFocusFailure]);

  return <InterfaceContext.Provider value={value}>{children}</InterfaceContext.Provider>;
}

const CLASSIC_ONLY: InterfaceContextValue = {
  applied: "classic", target: "classic", switchPending: false, setting: null, readState: "idle", bootstrapping: false, previewing: false, recovered: false, canManage: false,
  startPreview: async () => undefined, exitPreview: () => undefined, applyNow: () => undefined,
  publish: async () => { throw new Error("The company interface is not available here."); },
  refresh: async () => undefined, reportFocusFailure: () => undefined,
};

/** Classic outside the provider (screens rendered on their own, as in tests). */
export function useInterface(): InterfaceContextValue {
  return useContext(InterfaceContext) ?? CLASSIC_ONLY;
}
