// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ loadCallTeamPhones: vi.fn(), addCalls: vi.fn() }));
vi.mock("@jewelos/data/customers/calling", () => api);
vi.mock("./CallWorkViews", () => ({ ListHeading: ({ children, action }: { children: React.ReactNode; action: React.ReactNode }) => <div><h2>{children}</h2>{action}</div>,
  Filter: ({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }) => <select aria-label={label} onChange={(event) => onChange(event.target.value)} value={value}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> }));
vi.mock("./AfterCallSheet", async () => ({
  indiaParts: () => ({ day: "2026-12-26", time: "10:15" }), indiaMoment: (day: string, time: string) => `${day}T${time}:00+05:30`,
}));
import { AddCallsDrawer, typedMinutes } from "./AddCallsDrawer";
import { CallPhones } from "./CallPhones";

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const phone = (id: string, name: string, status: string, place: string, missing: string[] = [], department = "CRM") => ({ id, name, department, status, missing, place, alerts: false, seen_at: null, last_call_at: null });

describe("Team > Phones (migrations 0633, 0651)", () => {
  it("lists every employee with where they use JewelOS and why calls are not coming", async () => {
    api.loadCallTeamPhones.mockResolvedValue([phone("a", "Zzq Anu", "ready", "app"), phone("b", "Zzq Binu", "partly", "app", ["recordings"]), phone("c", "Zzq Charu", "iphone", "phone_browser"),
      phone("d", "Zzq Dev", "no_right", "app", ["calls"], "Sales"), phone("e", "Zzq Esha", "no_right", "computer", [], "Sales"), phone("f", "Zzq Farid", "no_right", "none", [], "Sales")]);
    render(<CallPhones />);
    const list = () => screen.getByRole("list", { name: "Phones" });
    await screen.findByRole("list", { name: "Phones" });
    expect(within(list()).getAllByRole("listitem")).toHaveLength(6);
    expect(list().textContent).toContain("iPhone, calls are added by hand"); expect(list().textContent).toContain("Not allowed: Call recordings");
    expect(list().textContent).toContain("Never signed in"); expect(list().textContent).toContain("Computer only");
    expect(screen.getByText(/^3 people are not set up for calls/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Calls coming in/ }));
    expect(within(list()).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /^App, no calls/ }));
    expect(list().textContent).toContain("Zzq Dev"); expect(list().textContent).toContain("Not allowed on the phone: Call history");
    fireEvent.click(screen.getByRole("button", { name: /^Everyone/ }));
    fireEvent.change(screen.getByLabelText("Department"), { target: { value: "Sales" } });
    expect(within(list()).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.change(screen.getByLabelText("Find a person"), { target: { value: "esha" } });
    expect(within(list()).getAllByRole("listitem")).toHaveLength(1);
  });
  it("says what stops a phone, and that every call of the last days is here (0656)", async () => {
    const told = { battery: true, checked_at: "2026-12-28T08:35:00Z", calls_on_phone: 84, missing_calls: 0, issue: null };
    api.loadCallTeamPhones.mockResolvedValue([{ ...phone("a", "Zzq Anu", "ready", "app"), ...told }, { ...phone("b", "Zzq Binu", "ready", "app"), ...told, battery: false, missing_calls: 2 },
      { ...phone("c", "Zzq Charu", "not_allowed", "app"), ...told, issue: "not_allowed" }]);
    render(<CallPhones />);
    const rows = within(await screen.findByRole("list", { name: "Phones" })).getAllByRole("listitem");
    expect(rows[0]!.textContent).toContain("All 84 calls of the last 3 days are here · checked"); expect(rows[0]!.textContent).not.toContain("background");
    expect(rows[1]!.textContent).toContain("2 of the phone's last 84 calls are missing"); expect(rows[1]!.textContent).toContain("The phone limits JewelOS in the background");
    expect(rows[2]!.textContent).toContain("Call history is not allowed on the phone. Ask them to open JewelOS and press Allow."); expect(rows[2]!.textContent).not.toContain("last 3 days");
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
