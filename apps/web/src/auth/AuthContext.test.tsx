// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

type Listener = (event: string, session: unknown) => void;

const mocks = vi.hoisted(() => {
  const state = {
    listener: null as Listener | null, profileReads: 0, hasStoredSession: true,
    profileError: null as { code: string; message: string } | null,
    sessionError: null as { name: string; code?: string } | null,
  };
  const session = { user: { id: "auth-1" }, access_token: "a", refresh_token: "r" };
  const refreshed = { ...session, access_token: "b" };
  const profile = { id: "p-1", auth_user_id: "auth-1", tenant_id: "t-1", branch_id: "b-1", user_role: "staff", account_status: "active", working_status: "active", is_login_enabled: true };
  const query = (table: string) => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      maybeSingle: async () => {
        if (table === "user_profiles") {
          state.profileReads += 1;
          return state.profileError ? { data: null, error: state.profileError } : { data: profile, error: null };
        }
        if (table === "branches") return { data: { id: "b-1", name: "Main" }, error: null };
        return { data: null, error: null };
      },
    };
    return builder;
  };
  const supabase = {
    from: vi.fn(query),
    rpc: vi.fn(async () => ({ data: null, error: { message: "not deployed" } })),
    functions: { invoke: vi.fn(async () => ({ data: { access_token: "a", refresh_token: "r" }, error: null })) },
    channel: vi.fn(() => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) })),
    removeChannel: vi.fn(),
    auth: {
      getSession: vi.fn(async () => {
        if (state.sessionError) {
          state.listener?.("INITIAL_SESSION", null);
          return { data: { session: null }, error: state.sessionError };
        }
        if (!state.hasStoredSession) return { data: { session: null }, error: null };
        // supabase-js reports the stored session as INITIAL_SESSION on subscribe.
        state.listener?.("INITIAL_SESSION", session);
        return { data: { session }, error: null };
      }),
      setSession: vi.fn(async () => {
        state.listener?.("SIGNED_IN", session);
        return { data: { session }, error: null };
      }),
      refreshSession: vi.fn(async () => {
        state.listener?.("TOKEN_REFRESHED", refreshed);
        return { data: { session: refreshed }, error: null };
      }),
      onAuthStateChange: vi.fn((listener: Listener) => {
        state.listener = listener;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signOut: vi.fn(async () => ({ error: null })),
    },
  };
  return { state, supabase };
});

vi.mock("@jewelos/api-client", () => ({ supabase: mocks.supabase }));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: () => undefined }));
vi.mock("@/features/dropdowns/api", () => ({ invalidateMasterOptions: () => undefined }));

vi.mock("@/features/notifications/phoneAlerts", () => ({ stopPhoneAlerts: vi.fn(async () => undefined) }));

import { AuthProvider, useAuth } from "./AuthContext";

function Probe() {
  const { status, branch, session, signIn, retrySession, logout } = useAuth();
  return <><p>{status}|{branch?.name ?? "-"}|{session?.access_token ?? "-"}</p>
    <button onClick={() => void signIn("synthetic", "password")}>Sign in</button>
    <button onClick={() => void retrySession()}>Retry</button>
    <button onClick={() => void logout()}>Sign out</button></>;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(mocks.state, { profileReads: 0, listener: null, hasStoredSession: true, profileError: null, sessionError: null });
});

describe("AuthProvider boot", () => {
  it("shares one profile load between the sign-in event and the sign-in caller", async () => {
    mocks.state.hasStoredSession = false;
    render(<AuthProvider><Probe /></AuthProvider>);
    await screen.findByText("signed_out|-|-");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText("authenticated|Main|a");
    expect(mocks.state.profileReads).toBe(1);
  });

  it("revalidates a confirmed session without restarting every profile-dependent page", async () => {
    const changed = vi.fn();
    function Page() {
      const { profile, access, preferences, branch } = useAuth();
      useEffect(changed, [profile, access, preferences, branch]);
      return <Probe />;
    }
    render(<AuthProvider><Page /></AuthProvider>);
    await screen.findByText(/^authenticated\|Main\|a$/);
    const before = changed.mock.calls.length;
    await act(async () => { mocks.state.listener?.("SIGNED_IN", { user: { id: "auth-1" }, access_token: "b", refresh_token: "r" }); });
    expect(mocks.state.profileReads).toBe(2);
    expect(changed.mock.calls.length).toBe(before);
  });
  it("opens with the stored session without forcing a token refresh", async () => {
    await act(async () => { render(<AuthProvider><Probe /></AuthProvider>); });
    await waitFor(() => expect(screen.getByText(/^authenticated\|Main\|a$/)).toBeTruthy());
    expect(mocks.state.profileReads).toBe(1);
    expect(mocks.supabase.auth.refreshSession).not.toHaveBeenCalled();
    expect(mocks.supabase.auth.signOut).not.toHaveBeenCalled();
  });

  it("recovers a temporarily unavailable session without clearing it", async () => {
    mocks.state.sessionError = { name: "AuthRetryableFetchError" };
    render(<AuthProvider><Probe /></AuthProvider>);
    await screen.findByText("unavailable|-|-");
    expect(mocks.supabase.auth.signOut).not.toHaveBeenCalled();
    mocks.state.sessionError = null;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("authenticated|Main|a");
  });

  it("keeps the session through a profile database timeout", async () => {
    mocks.state.profileError = { code: "57014", message: "canceling statement due to statement timeout" };
    render(<AuthProvider><Probe /></AuthProvider>);
    await screen.findByText("unavailable|-|a", {}, { timeout: 3000 });
    expect(mocks.state.profileReads).toBe(2);
    expect(mocks.supabase.auth.signOut).not.toHaveBeenCalled();
    mocks.state.profileError = null;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("authenticated|Main|a");
  });

  it("returns a genuinely expired session to sign-in", async () => {
    mocks.state.sessionError = { name: "AuthApiError", code: "session_expired" };
    render(<AuthProvider><Probe /></AuthProvider>);
    await screen.findByText("signed_out|-|-");
    expect(mocks.state.profileReads).toBe(0);
  });

  it("rereads storage after a competing tab rotated the token", async () => {
    mocks.supabase.auth.getSession.mockImplementationOnce(async () => {
      mocks.state.listener?.("SIGNED_OUT", null);
      return { data: { session: null }, error: { name: "AuthApiError", code: "refresh_token_already_used" } };
    });
    render(<AuthProvider><Probe /></AuthProvider>);
    await screen.findByText("authenticated|Main|a");
    expect(mocks.supabase.auth.getSession).toHaveBeenCalledTimes(2);
  });

  it("goes to sign-in when rereading confirms the refresh token was revoked", async () => {
    mocks.state.sessionError = { name: "AuthApiError", code: "refresh_token_not_found" };
    render(<AuthProvider><Probe /></AuthProvider>);
    await screen.findByText("signed_out|-|-");
    expect(mocks.supabase.auth.getSession).toHaveBeenCalledTimes(2);
  });

  it("signs out only the current session", async () => {
    render(<AuthProvider><Probe /></AuthProvider>);
    await screen.findByText("authenticated|Main|a");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(mocks.supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" }));
  });

  it("clears the session when Supabase reports sign-out", async () => {
    render(<AuthProvider><Probe /></AuthProvider>);
    await screen.findByText("authenticated|Main|a");
    localStorage.setItem("jewelos.phoneAlerts", "old-device");
    localStorage.setItem("jewelos.browserAlerts", "old-browser");
    mocks.state.hasStoredSession = false;
    await act(async () => { mocks.state.listener?.("SIGNED_OUT", null); });
    await screen.findByText("signed_out|-|-");
    expect(localStorage.getItem("jewelos.phoneAlerts")).toBeNull();
    expect(localStorage.getItem("jewelos.browserAlerts")).toBeNull();
  });
});
