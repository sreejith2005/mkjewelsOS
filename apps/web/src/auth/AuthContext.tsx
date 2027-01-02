import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@jewelos/api-client";
import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import type { Branch, UserProfile } from "@/types";
import { DEFAULT_USER_PREFERENCES, builtinAccessContext, validateAccessContext, type AccessContext, type UserPreferences } from "@jewelos/core";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { usernameLoginFunctionError } from "./functionError";
import { invalidateMasterOptions } from "@/features/dropdowns/api";
import { resetCrmSessionState } from "@/features/customers/crmSessionReset";

type AuthStatus = "loading" | "unavailable" | "signed_out" | "authenticated" | "incomplete" | "blocked";

type AuthContextValue = {
  /** Server-resolved permissions and dashboard authority for the signed-in user. */
  access: AccessContext | null;
  branch: Branch | null;
  logout: () => Promise<void>;
  /**
   * The signed-in profile. `user_role` is the effective role (dashboard
   * authority when one is set), matching what the database's role-level rules
   * see; the assigned role is `access.baseRole`.
   */
  profile: UserProfile | null;
  preferences: UserPreferences;
  refreshAccess: () => Promise<void>;
  refreshPreferences: () => Promise<void>;
  retrySession: () => Promise<void>;
  session: Session | null;
  signIn: (username: string, password: string) => Promise<string | null>;
  status: AuthStatus;
  statusMessage: string | null;
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function fetchAccessContext(profile: UserProfile): Promise<AccessContext> {
  const { data, error } = await supabase.rpc("get_my_access_context");
  // Before migration 0156 is deployed the RPC does not exist. Fall back to the
  // shipped role behaviour; the database remains the authorization boundary.
  if (error) return builtinAccessContext(profile);
  try {
    return validateAccessContext(data);
  } catch {
    return builtinAccessContext(profile);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [access, setAccess] = useState<AccessContext | null>(null);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_USER_PREFERENCES);
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const forcedSignOut = useRef(false);
  const sessionChecks = useRef(0);
  const identityGeneration = useRef(0);
  // The auth user whose profile is loaded or loading. A token refresh for the
  // same user changes nothing a profile load reads, so it must not start one.
  const profileUserId = useRef<string | null>(null);
  const pendingProfile = useRef<{ userId: string; generation: number; request: Promise<void> } | null>(null);

  const refreshPreferences = useCallback(async () => {
    const generation = identityGeneration.current;
    const { data } = await supabase.from("user_preferences").select("preferences").maybeSingle();
    if (generation !== identityGeneration.current) return;
    const next = (data?.preferences as UserPreferences | undefined) ?? DEFAULT_USER_PREFERENCES;
    setPreferences((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next);
  }, []);

  const applyProfile = useCallback(async (nextProfile: UserProfile) => {
    const generation = identityGeneration.current;
    const nextAccess = await fetchAccessContext(nextProfile);
    if (generation !== identityGeneration.current) return;
    // Revalidation still reaches the server. Preserve unchanged snapshots so
    // profile-dependent pages do not restart their reads on focus/auth events.
    setAccess((current) => JSON.stringify(current) === JSON.stringify(nextAccess) ? current : nextAccess);
    const resolved = { ...nextProfile, user_role: nextAccess.effectiveRole };
    setProfile((current) => JSON.stringify(current) === JSON.stringify(resolved) ? current : resolved);
  }, []);

  const fetchProfile = useCallback(async (nextSession: Session) => {
    invalidateMasterOptions();
    // A different person: forget what the CRM remembered for the one before.
    if (profileUserId.current !== nextSession.user.id) resetCrmSessionState();
    const generation = ++identityGeneration.current;
    profileUserId.current = nextSession.user.id;
    setSession(nextSession);
    const { data: nextProfile, error } = await retryInterruptedRead(() => supabase
      .from("user_profiles")
      .select("*")
      .eq("auth_user_id", nextSession.user.id)
      .maybeSingle());
    if (generation !== identityGeneration.current) return;
    if (error) {
      profileUserId.current = null;
      setStatus("unavailable");
      setStatusMessage("Your account could not load. Try connecting again.");
      return;
    }
    if (!nextProfile) {
      setProfile(null);
      setAccess(null);
      setBranch(null);
      setStatus("incomplete");
      setStatusMessage("Your account is not fully set up. Please contact your admin.");
      return;
    }

    // `account_status` is introduced by migration 0016. Keep the established
    // active-session guard authoritative until that migration is present.
    const accountIsExplicitlyBlocked = nextProfile.account_status != null && nextProfile.account_status !== "active";
    if (accountIsExplicitlyBlocked || nextProfile.working_status === "resigned" || nextProfile.is_login_enabled === false) {
      setProfile(nextProfile);
      profileUserId.current = null;
      forcedSignOut.current = true;
      setStatus("blocked");
      setStatusMessage(
        nextProfile.working_status === "resigned" || nextProfile.account_status === "left"
          ? "This account belongs to a resigned employee and can no longer sign in. Contact your admin if this is incorrect."
          : nextProfile.account_status === "suspended"
            ? "This account has been suspended. Please contact your admin."
            : "Login has been disabled for this account. Please contact your admin.",
      );
      await supabase.auth.signOut({ scope: "local" });
      setSession(null);
      return;
    }

    // Access, branch and preferences are independent reads, so they run
    // together instead of one after another before the app can open.
    const [, { data: nextBranch }] = await Promise.all([
      applyProfile(nextProfile),
      supabase.from("branches").select("*").eq("id", nextProfile.branch_id).maybeSingle(),
      refreshPreferences(),
    ]);
    if (generation !== identityGeneration.current) return;
    setBranch((current) => JSON.stringify(current) === JSON.stringify(nextBranch) ? current : nextBranch);
    setStatusMessage(null);
    setStatus("authenticated");
  }, [applyProfile, refreshPreferences]);

  const loadProfile = useCallback((nextSession: Session) => {
    const userId = nextSession.user.id;
    const pending = pendingProfile.current;
    // setSession emits SIGNED_IN before the username sign-in caller resumes.
    // Share the pending bootstrap while still revalidating later sign-ins.
    if (pending?.userId === userId && pending.generation === identityGeneration.current && profileUserId.current === userId) {
      setSession(nextSession);
      return pending.request;
    }
    const request = fetchProfile(nextSession);
    pendingProfile.current = { userId, generation: identityGeneration.current, request };
    const clear = () => {
      if (pendingProfile.current?.request === request) pendingProfile.current = null;
    };
    void request.then(clear, clear);
    return request;
  }, [fetchProfile]);

  /**
   * Reloads the signed-in profile and access snapshot. Called when permission,
   * authority, or organization data changes so the UI never keeps stale access;
   * the server re-evaluates on every request regardless.
   */
  const refreshAccess = useCallback(async () => {
    if (!session) return;
    const generation = identityGeneration.current;
    const { data: nextProfile, error } = await supabase
      .from("user_profiles")
      .select("*")
      .eq("auth_user_id", session.user.id)
      .maybeSingle();
    if (generation !== identityGeneration.current || error || !nextProfile) return;
    await applyProfile(nextProfile);
  }, [applyProfile, session]);

  useTenantRealtimeRefresh({ tenantId: status === "authenticated" ? profile?.tenant_id : null, topics: ["settings", "organization"], refresh: async () => { await Promise.all([refreshAccess(), refreshPreferences()]); } });

  const clearSession = useCallback(() => {
    identityGeneration.current += 1;
    profileUserId.current = null;
    invalidateMasterOptions();
    resetCrmSessionState();
    // A later sign-in must register again if this device was revoked remotely.
    try {
      for (const key of ["jewelos.phoneAlerts", "jewelos.browserAlerts"]) localStorage.removeItem(key);
    } catch { /* Browser storage may be unavailable. */ }
    setPreferences(DEFAULT_USER_PREFERENCES);
    setSession(null);
    setProfile(null);
    setAccess(null);
    setBranch(null);
    setStatusMessage(null);
    setStatus("signed_out");
  }, []);

  const retrySession = useCallback(async () => {
    const generation = ++identityGeneration.current;
    setStatus("loading");
    setStatusMessage(null);
    // The SDK already refreshes an expiring session. Only the direct result
    // distinguishes an unavailable auth service from a missing session.
    sessionChecks.current += 1;
    const readSession = () => supabase.auth.getSession().catch(() => null);
    let result;
    try {
      result = await readSession();
      const code = result?.error?.code;
      if (generation === identityGeneration.current &&
        (code === "refresh_token_not_found" || code === "refresh_token_already_used")) {
        // A competing tab may already have saved a replacement session.
        result = await readSession();
      }
    } finally {
      sessionChecks.current -= 1;
    }
    if (generation !== identityGeneration.current) return;
    if (!result || result.error) {
      const error = result?.error;
      const terminalCodes = ["refresh_token_not_found", "refresh_token_already_used", "session_expired", "session_not_found"];
      if (error?.name === "AuthSessionMissingError" || (error?.code && terminalCodes.includes(error.code))) {
        clearSession();
      } else {
        setStatus("unavailable");
        setStatusMessage("Your session could not be checked. Try connecting again.");
      }
      return;
    }
    if (!result.data.session) clearSession();
    else await loadProfile(result.data.session);
  }, [clearSession, loadProfile]);

  useEffect(() => {
    let active = true;
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active || event === "INITIAL_SESSION") return;
      if (nextSession) {
        if (event === "TOKEN_REFRESHED" && profileUserId.current === nextSession.user.id) setSession(nextSession);
        else void loadProfile(nextSession);
      } else if (event === "SIGNED_OUT" && forcedSignOut.current) {
        forcedSignOut.current = false;
      } else if (event === "SIGNED_OUT" && sessionChecks.current === 0) {
        // The SDK also emits SIGNED_OUT after a rejected refresh. Let it
        // finish writing to storage before checking what this tab can restore.
        queueMicrotask(() => { if (active && sessionChecks.current === 0) void retrySession(); });
      }
    });
    void retrySession();
    return () => {
      active = false;
      identityGeneration.current += 1;
      listener.subscription.unsubscribe();
    };
  }, [loadProfile, retrySession]);

  // Ask the browser not to clear the saved sign-in when the device is short of space. Asked on every start, not only after
  // signing in: browsers agree more readily for a site that is used often.
  useEffect(() => {
    if (status === "authenticated") void Promise.resolve().then(() => navigator.storage?.persist?.()).catch(() => undefined);
  }, [status]);

  const signIn = useCallback(async (username: string, password: string) => {
    setStatusMessage(null);
    try {
      const { data, error } = await supabase.functions.invoke<{ access_token?: string; refresh_token?: string; error?: string }>("username-password-login", { body: { username, password } });
      if (error || !data?.access_token || !data.refresh_token) {
        setStatus("signed_out");
        return error ? await usernameLoginFunctionError(error) : "Login failed. Please contact your administrator and quote LOGIN-UNKNOWN.";
      }
      const { data: sessionData, error: sessionError } = await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
      if (sessionError || !sessionData.session) { setStatus("signed_out"); return "Sign-in failed"; }
      await loadProfile(sessionData.session);
      return null;
    } catch (error) {
      setStatus("signed_out");
      return error instanceof Error ? error.message : "Sign-in failed";
    }
  }, [loadProfile]);

  const logout = useCallback(async () => {
    // The phone stops getting this person's alerts (Android app, 0600); never holds sign-out up for long.
    await import("@/features/notifications/phoneAlerts").then((module) => module.stopPhoneAlerts()).catch(() => undefined);
    await supabase.auth.signOut({ scope: "local" });
  }, []);

  return (
    <AuthContext.Provider value={{ access, branch, logout, preferences, profile, refreshAccess, refreshPreferences, retrySession, session, signIn, status, statusMessage }}>
      {children}
    </AuthContext.Provider>
  );
}

/** The sign-in state, or null outside the provider (screens rendered on their own, as in tests). */
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}
