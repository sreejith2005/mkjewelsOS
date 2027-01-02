// @vitest-environment jsdom
import { createJewelosClient } from "@jewelos/api-client/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const KEY = "sb-project-auth-token";
const now = () => Math.floor(Date.now() / 1000);
const stored = () => localStorage.getItem(KEY);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" } });

/** The real Supabase client, opened with a saved sign-in whose hour is over, against the given answer. */
async function open(answer: () => Response) {
  localStorage.setItem(KEY, JSON.stringify({ access_token: "a.b.c", refresh_token: "saved", token_type: "bearer", expires_in: 3600, expires_at: now() - 60, user: { id: "u-1" } }));
  const fetch = vi.fn(async () => answer());
  vi.stubGlobal("fetch", fetch);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const client = createJewelosClient({ url: "https://project.supabase.co", anonKey: "anon" });
  const reading = client.auth.getSession();
  await vi.advanceTimersByTimeAsync(60_000);
  const result = await reading;
  await client.auth.stopAutoRefresh();
  return { client, fetch, result };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("the saved sign-in", () => {
  it.each([
    ["too many requests", () => json(429, { code: "over_request_rate_limit", message: "Request rate limit reached" })],
    ["a renewal running at the same moment", () => json(409, { code: "conflict", message: "Too many concurrent token refresh requests" })],
    ["an office network's block page", () => new Response("<html>Blocked</html>", { status: 403 })],
    ["the server being down", () => json(503, { message: "unavailable" })],
  ])("outlives %s", async (_name, answer) => {
    const { result } = await open(answer);
    expect(result.data.session).toBeNull();
    expect(result.error?.name).toBe("AuthRetryableFetchError");
    expect(stored()).toContain("saved");
  });

  it("ends when the server says it was revoked", async () => {
    const { result } = await open(() => json(400, { code: "refresh_token_not_found", message: "Invalid Refresh Token" }));
    expect(result.data.session).toBeNull();
    expect(stored()).toBeNull();
  });

  it("is renewed and kept when the server agrees", async () => {
    const { result } = await open(() => json(200, { access_token: "d.e.f", refresh_token: "next", token_type: "bearer", expires_in: 3600, expires_at: now() + 3600, user: { id: "u-1" } }));
    expect(result.data.session?.refresh_token).toBe("next");
    expect(stored()).toContain("next");
  });
});
