import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ functions: { invoke: mocks.invoke } }) }));
import { GOOGLE_CALENDAR_NOT_CONFIGURED, GOOGLE_CALENDAR_UNAVAILABLE, createGoogleCalendarLink, googleCalendarSetup, resetGoogleCalendarSetupForTests, syncGoogleCalendars } from "./google";
beforeEach(() => { mocks.invoke.mockReset(); resetGoogleCalendarSetupForTests(); });
const ready = { data: { configured: true }, error: null };

it("explains that Google Calendar is not switched on when the function cannot be reached", async () => {
  mocks.invoke.mockResolvedValue({ data: null, error: Object.assign(new Error("Failed to send a request to the Edge Function"), { name: "FunctionsFetchError" }) });
  await expect(createGoogleCalendarLink()).rejects.toThrow(GOOGLE_CALENDAR_UNAVAILABLE);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
});

it("keeps the server's own reason when the function answers", async () => {
  mocks.invoke.mockResolvedValueOnce(ready).mockResolvedValueOnce({ data: null, error: Object.assign(new Error("Edge Function returned a non-2xx status code"), { name: "FunctionsHttpError", context: Response.json({ error: "Only a permission manager can connect someone else" }, { status: 403 }) }) });
  await expect(createGoogleCalendarLink("p2")).rejects.toThrow("Only a permission manager can connect someone else");
});

it("returns the sign-in link", async () => {
  mocks.invoke.mockResolvedValueOnce(ready).mockResolvedValueOnce({ data: { url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" }, error: null });
  expect(await createGoogleCalendarLink("p1")).toBe("https://accounts.google.com/o/oauth2/v2/auth?x=1");
  expect(mocks.invoke).toHaveBeenCalledWith("google-calendar", { body: { action: "link", profile_id: "p1" } });
});

it("asks once whether Google Calendar is set up and then calls nothing else when it is not", async () => {
  mocks.invoke.mockResolvedValue({ data: { configured: false }, error: null });
  expect(await googleCalendarSetup()).toBe("not_configured");
  await expect(syncGoogleCalendars()).rejects.toThrow(GOOGLE_CALENDAR_NOT_CONFIGURED);
  await expect(createGoogleCalendarLink()).rejects.toThrow(GOOGLE_CALENDAR_NOT_CONFIGURED);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).toHaveBeenCalledWith("google-calendar", { body: { action: "config" } });
});

it("reads an older deployment's 503 as not set up", async () => {
  mocks.invoke.mockResolvedValue({ data: null, error: Object.assign(new Error("non-2xx"), { name: "FunctionsHttpError", context: new Response("{}", { status: 503 }) }) });
  expect(await googleCalendarSetup()).toBe("not_configured");
});
