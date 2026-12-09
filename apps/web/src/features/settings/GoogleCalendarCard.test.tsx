// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  setup: vi.fn(() => Promise.resolve("ready")), status: vi.fn(), overview: vi.fn(), link: vi.fn(), disconnect: vi.fn(), sync: vi.fn(), autoSync: vi.fn(),
  toastSuccess: vi.fn(), toastError: vi.fn(),
}));
vi.mock("@jewelos/data/calendar/google", () => ({
  googleCalendarSetup: mocks.setup, loadGoogleCalendarStatus: mocks.status, loadGoogleCalendarOverview: mocks.overview,
  createGoogleCalendarLink: mocks.link, disconnectGoogleCalendar: mocks.disconnect, syncMyGoogleCalendar: mocks.sync, setGoogleCalendarAutoSync: mocks.autoSync,
}));
vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

import { GoogleCalendarCard } from "./GoogleCalendarCard";

afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.setup.mockImplementation(() => Promise.resolve("ready")); window.history.replaceState({}, "", "/"); });

const off = { connected: false, needsReconnect: false, autoSync: true, googleEmail: null, connectedAt: null, lastSyncedAt: null, lastError: null, connectedByName: null };
const on = { ...off, connected: true, googleEmail: "neha@gmail.com", connectedAt: "2026-12-09T05:00:00Z", lastSyncedAt: "2026-12-09T06:00:00Z" };

describe("Settings › Google Calendar", () => {
  it("connects with one press: straight to Google's own sign-in, for the person only", async () => {
    mocks.status.mockResolvedValue(off);
    mocks.link.mockResolvedValue("https://accounts.google.com/o/oauth2/v2/auth?state=x");
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign } as Location);
    render(<GoogleCalendarCard canManageOthers={false} />);
    expect(await screen.findByText("Securely connect your Google account. You can disconnect it anytime.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Connect Google Calendar/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=x"));
    expect(mocks.link).toHaveBeenCalledWith();
    expect(screen.queryByText(/someone else/i)).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    vi.restoreAllMocks();
  });

  it("shows the connection, syncs now, pauses automatic sync and disconnects after a confirm", async () => {
    mocks.status.mockResolvedValue(on);
    mocks.sync.mockResolvedValue({ created: 1, updated: 0, failed: 0 });
    mocks.autoSync.mockResolvedValue(undefined);
    mocks.disconnect.mockResolvedValue(undefined);
    render(<GoogleCalendarCard canManageOthers={false} />);
    expect(await screen.findByText("neha@gmail.com")).toBeTruthy();
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Sync Now/ }));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Google Calendar is up to date."));
    fireEvent.click(screen.getByRole("checkbox", { name: /Automatically synchronize my tasks/ }));
    await waitFor(() => expect(mocks.autoSync).toHaveBeenCalledWith(false));
    expect(await screen.findByText("Paused")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Disconnect$/ }));
    expect(mocks.disconnect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Yes, disconnect" }));
    await waitFor(() => expect(mocks.disconnect).toHaveBeenCalledWith());
  });

  it("asks to reconnect when Google refused the stored sign-in", async () => {
    mocks.status.mockResolvedValue({ ...on, needsReconnect: true });
    render(<GoogleCalendarCard canManageOthers={false} />);
    expect(await screen.findByText("Your Google Calendar connection has expired. Please reconnect your account.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Reconnect/ })).toBeTruthy();
  });

  it("explains the result after returning from Google", async () => {
    window.history.replaceState({}, "", "/settings?calendar=connected");
    mocks.status.mockResolvedValue(on);
    render(<GoogleCalendarCard canManageOthers={false} />);
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/connected/)));
    expect(window.location.search).toBe("");
  });

  it("tells employees it is temporarily unavailable when the server is not set up, without setup details", async () => {
    mocks.setup.mockImplementation(() => Promise.resolve("not_configured"));
    mocks.status.mockResolvedValue(off);
    render(<GoogleCalendarCard canManageOthers={false} />);
    expect(await screen.findByText("Google Calendar is temporarily unavailable. Please contact your administrator.")).toBeTruthy();
    expect(screen.queryByText(/GOOGLE_CALENDAR/)).toBeNull();
    expect((screen.getByRole("button", { name: /Connect Google Calendar/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("gives administrators the setup note and the integration overview, with no per-person links", async () => {
    mocks.setup.mockImplementation(() => Promise.resolve("not_configured"));
    mocks.status.mockResolvedValue(off);
    mocks.overview.mockResolvedValue({ activePeople: 75, connected: 12, notConnected: 63, needsReconnect: 1, failing: 1, lastSyncedAt: "2026-12-09T06:00:00Z" });
    render(<GoogleCalendarCard canManageOthers />);
    expect(await screen.findByText(/one-time setup with Google/)).toBeTruthy();
    const overview = await screen.findByRole("region", { name: "Google Calendar Integration" });
    expect(overview.textContent).toContain("12 of 75");
    expect(overview.textContent).toContain("63");
    expect(overview.textContent).toContain("Need attention2");
    expect(screen.queryByText(/Connect for them/)).toBeNull();
  });
});
