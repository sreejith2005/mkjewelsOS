// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadCallTeamPhones: vi.fn(), addCalls: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => api);
vi.mock("./CallWorkViews", () => ({ ListHeading: ({ children, action }: { children: React.ReactNode; action: React.ReactNode }) => <div><h2>{children}</h2>{action}</div> }));
vi.mock("./AfterCallSheet", async () => ({
  indiaParts: () => ({ day: "2026-12-26", time: "10:15" }), indiaMoment: (day: string, time: string) => `${day}T${time}:00+05:30`,
}));
import { AddCallsDrawer, typedMinutes } from "./AddCallsDrawer";
import { CallPhones } from "./CallPhones";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const phone = (id: string, name: string, status: string, missing: string[] = []) => ({ id, name, department: "CRM", status, missing, seen_at: null, last_call_at: null });

describe("Team > Phones (migration 0633)", () => {
  it("shows who is not sending calls and why, then who is", async () => {
    api.loadCallTeamPhones.mockResolvedValue([phone("a", "Zzq Anu", "ready"), phone("b", "Zzq Binu", "partly", ["recordings"]), phone("c", "Zzq Charu", "iphone"), phone("d", "Zzq Dev", "not_allowed", ["calls"])]);
    render(<CallPhones />);
    const off = await screen.findByRole("list", { name: "Phones not working" });
    expect(within(off).getAllByRole("listitem")).toHaveLength(2);
    expect(off.textContent).toContain("Zzq Charu"); expect(off.textContent).toContain("iPhone, calls are added by hand");
    expect(off.textContent).toContain("Call history not allowed on the phone");
    fireEvent.click(screen.getByRole("button", { name: /^Working/ }));
    const on = screen.getByRole("list", { name: "Phones working" });
    expect(on.textContent).toContain("Zzq Anu"); expect(on.textContent).toContain("Not allowed: Call recordings");
  });
});

describe("Add calls (migration 0633)", () => {
  it("adds several phone and WhatsApp calls with their time and length", async () => {
    api.addCalls.mockResolvedValue({ added: 2, known: 0, new_clients: 0 });
    const onAdded = vi.fn();
    render(<AddCallsDrawer onAdded={onAdded} onClose={() => undefined} />);
    fireEvent.change(screen.getByLabelText("Number"), { target: { value: "98200 58701" } });
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "4:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Another call" }));
    const second = within(screen.getByRole("group", { name: "Call 2" }));
    fireEvent.change(second.getByLabelText("Number"), { target: { value: "9820058702" } });
    fireEvent.change(second.getByLabelText("Who called"), { target: { value: "missed" } });
    fireEvent.click(second.getByRole("button", { name: "Phone" }));
    fireEvent.click(screen.getByRole("button", { name: "Add 2 calls" }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith("Added 2 calls."));
    expect(api.addCalls).toHaveBeenCalledWith([
      expect.objectContaining({ kind: "outgoing", channel: "whatsapp", duration_seconds: 270, started_at: "2026-12-26T10:15:00+05:30", name: null }),
      expect.objectContaining({ kind: "missed", channel: "phone", duration_seconds: 0 }),
    ]);
  });
  it("says which call is incomplete and sends nothing; keeps the rows when the server refuses", async () => {
    render(<AddCallsDrawer onAdded={() => undefined} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Add call" }));
    expect(screen.getByRole("alert").textContent).toContain("type the number");
    expect(api.addCalls).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Number"), { target: { value: "9820058701" } });
    api.addCalls.mockRejectedValue(new Error("Call 1: choose a time in the last 30 days"));
    fireEvent.click(screen.getByRole("button", { name: "Add call" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("last 30 days"));
    expect((screen.getByLabelText("Number") as HTMLInputElement).value).toBe("9820058701");
  });
  it("reads minutes the ways people type them", () => {
    expect([typedMinutes("4"), typedMinutes("4.5"), typedMinutes("4:30"), typedMinutes(""), typedMinutes("abc")]).toEqual([240, 270, 270, 0, null]);
  });
});
