// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ status: vi.fn(), people: vi.fn(), link: vi.fn(), disconnect: vi.fn(), sync: vi.fn(), toastSuccess: vi.fn(), toastError: vi.fn() }));
vi.mock("@jewelos/data/calendar/google", () => ({ loadGoogleCalendarStatus: mocks.status, loadGoogleCalendarPeople: mocks.people, createGoogleCalendarLink: mocks.link, disconnectGoogleCalendar: mocks.disconnect, syncGoogleCalendars: mocks.sync }));
vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

import { GoogleCalendarCard } from "./GoogleCalendarCard";

afterEach(() => { cleanup(); vi.clearAllMocks(); window.history.replaceState({}, "", "/"); });

const off = { connected: false, googleEmail: null, connectedAt: null, lastSyncedAt: null, lastError: null, connectedByName: null };

describe("Settings › Google Calendar", () => {
  it("starts the person's own Google sign-in", async () => {
    mocks.status.mockResolvedValue(off);
    mocks.link.mockResolvedValue("https://accounts.google.com/o/oauth2/v2/auth?state=x");
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign } as Location);
    render(<GoogleCalendarCard canManageOthers={false} />);
    fireEvent.click(await screen.findByRole("button", { name: /Connect Google Calendar/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=x"));
    expect(mocks.link).toHaveBeenCalledWith();
    expect(screen.queryByText(/Connect for someone else/)).toBeNull();
    vi.restoreAllMocks();
  });

  it("lets a permission manager create a link for someone else and disconnect a person", async () => {
    mocks.status.mockResolvedValue(off);
    mocks.people.mockResolvedValue([
      { id: "ram", name: "Ram Rai Malani", departmentName: "Management", branchName: "Bandra", connected: false, googleEmail: null, connectedAt: null, lastError: null },
      { id: "neha", name: "Neha Jaiswal", departmentName: "Sales", branchName: "Bandra", connected: true, googleEmail: "neha@example.com", connectedAt: "2026-12-09T05:00:00Z", lastError: null },
    ]);
    mocks.link.mockResolvedValue("https://accounts.google.com/o/oauth2/v2/auth?state=ram");
    mocks.disconnect.mockResolvedValue(undefined);
    render(<GoogleCalendarCard canManageOthers />);
    fireEvent.click(await screen.findByRole("button", { name: /Connect for them/ }));
    expect(await screen.findByText("Link for Ram Rai Malani")).toBeTruthy();
    expect(mocks.link).toHaveBeenCalledWith("ram");
    fireEvent.click(screen.getAllByRole("button", { name: /Disconnect/ })[0]!);
    await waitFor(() => expect(mocks.disconnect).toHaveBeenCalledWith("neha"));
  });

  it("explains the result after returning from Google", async () => {
    window.history.replaceState({}, "", "/settings?calendar=expired");
    mocks.status.mockResolvedValue(off);
    render(<GoogleCalendarCard canManageOthers={false} />);
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(/expired/)));
    expect(window.location.search).toBe("");
  });
});
