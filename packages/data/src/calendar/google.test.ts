import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ functions: { invoke: mocks.invoke } }) }));
import { GOOGLE_CALENDAR_UNAVAILABLE, createGoogleCalendarLink } from "./google";
beforeEach(() => mocks.invoke.mockReset());

it("explains that Google Calendar is not switched on when the function cannot be reached", async () => {
  mocks.invoke.mockResolvedValue({ data: null, error: Object.assign(new Error("Failed to send a request to the Edge Function"), { name: "FunctionsFetchError" }) });
  await expect(createGoogleCalendarLink()).rejects.toThrow(GOOGLE_CALENDAR_UNAVAILABLE);
});

it("keeps the server's own reason when the function answers", async () => {
  mocks.invoke.mockResolvedValue({ data: null, error: Object.assign(new Error("Edge Function returned a non-2xx status code"), { name: "FunctionsHttpError", context: Response.json({ error: "Google Calendar is not set up yet" }, { status: 503 }) }) });
  await expect(createGoogleCalendarLink()).rejects.toThrow("Google Calendar is not set up yet");
});

it("returns the sign-in link", async () => {
  mocks.invoke.mockResolvedValue({ data: { url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" }, error: null });
  expect(await createGoogleCalendarLink("p1")).toBe("https://accounts.google.com/o/oauth2/v2/auth?x=1");
  expect(mocks.invoke).toHaveBeenCalledWith("google-calendar", { body: { action: "link", profile_id: "p1" } });
});
