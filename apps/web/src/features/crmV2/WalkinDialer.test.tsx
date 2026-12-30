// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DialPage, DialPerson } from "@jewelos/core/walkinDial";

const mocks = vi.hoisted(() => ({ dial: vi.fn(), lookup: vi.fn(), register: vi.fn(), client360: vi.fn() }));
vi.mock("@jewelos/data/customers/crmV2", () => ({
  dialCrmV2Clients: mocks.dial, lookupCrmV2Walkin: mocks.lookup, loadCrmV2Client360: mocks.client360, isCrmV2Merged: (value: object) => "merged_into" in value,
}));
vi.mock("@/features/crm/api", () => ({ registerCrmWalkin: mocks.register, requestKey: () => "key", loadCrmWorkspace: vi.fn() }));
import { WalkinDialer } from "./WalkinDialer";

const person = (phone: string, name: string, extra: Partial<DialPerson> = {}): DialPerson =>
  ({ client_code: `MKV-${phone.slice(-4)}`, name, phone, place: "Mumbai", type: "Client", last_contacted_at: null, franchise: "Mumbai", ...extra });
const everyone = [person("918080312345", "Zzq Asha"), person("918080399999", "Zzq Bina"), person("918081100000", "Zzq Chirag")];
const answer = (digits: string, people = everyone.filter((item) => item.phone!.startsWith(`91${digits}`)), total = people.length): DialPage => ({ digits, people, total, loaded: people.length });
const STORES = [{ id: "b1", name: "Bandra" }];
const navigate = vi.fn(); const onRegistered = vi.fn();
const registered = { result: "registered", repeated_request: false, entry: { id: "0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4a", client_name: "Zzq", assigned_name: null } };

const open = (props: Partial<Parameters<typeof WalkinDialer>[0]> = {}) =>
  render(<WalkinDialer branch="b1" navigate={navigate} onBranch={vi.fn()} onClose={vi.fn()} onRegistered={onRegistered} stores={STORES} {...props} />);
/** Types on the phone's own keyboard: each key goes in at the end of the number. */
const tap = (keys: string) => { for (const key of keys) fireEvent.change(number(), { target: { value: number().value + key } }); };
const pause = (ms = 300) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const names = () => screen.queryAllByRole("listitem").map((row) => /Zzq (?:Asha|Bina|Chirag)/.exec(row.textContent ?? "")?.[0] ?? "");
const number = () => (screen.getByLabelText("Mobile number") as HTMLInputElement);
const action = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

beforeEach(() => {
  mocks.dial.mockImplementation((digits: string) => Promise.resolve(answer(digits)));
  mocks.lookup.mockImplementation((q: string) => Promise.resolve({ q, phone: `91${q}`, people: everyone.filter((item) => item.phone === `91${q}`).map((item) => ({ ...item, store: "v2", city: item.place, verify_status: null })) }));
  mocks.register.mockResolvedValue(registered);
  mocks.client360.mockResolvedValue({ merged_into: "x" });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("New walk-in dialer", () => {
  it("A: shows everyone whose number starts with the digits, without a Search button", async () => {
    open();
    tap("80803");
    await waitFor(() => expect(names()).toEqual(["Zzq Asha", "Zzq Bina"]));
    expect(mocks.dial).toHaveBeenCalledTimes(1);
    expect(mocks.dial).toHaveBeenCalledWith("80803", 0, expect.any(AbortSignal));
    const row = screen.getAllByRole("listitem")[0]!;
    expect(row.textContent).toContain("80803 12345");
    expect(row.textContent).toContain("MKV-2345 · Mumbai");
    expect(row.querySelector("strong")?.textContent).toBe("80803");
    expect(screen.getByText("2 matching clients")).toBeTruthy();
  });

  it("shows matches from the first digit", async () => {
    open();
    expect(screen.getByText("Enter the mobile number to find or add a client.")).toBeTruthy();
    tap("8");
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(mocks.dial).toHaveBeenCalledWith("8", 0, expect.any(AbortSignal));
  });

  it("does not say nobody has it after one or two digits: a database without 0579 does not read them", async () => {
    open();
    tap("70");
    expect(await screen.findByText("Keep typing the number.")).toBeTruthy();
    expect(screen.queryByText(/No client's number/)).toBeNull();
    tap("7");
    expect(await screen.findByText(/No client's number starts with 707/)).toBeTruthy();
  });

  it("still finds clients at the 3rd digit when one digit got no answer", async () => {
    mocks.dial.mockImplementation((digits: string) => Promise.resolve(digits.length < 3 ? answer(digits, []) : answer(digits)));
    open();
    tap("8"); await pause();
    expect(screen.getByText("Keep typing the number.")).toBeTruthy();
    tap("08");
    await waitFor(() => expect(names()).toHaveLength(3));
  });

  it("B: narrows with the next digit, with no new request when everyone is already loaded", async () => {
    open();
    tap("808");
    await waitFor(() => expect(names()).toHaveLength(3));
    tap("0");
    await waitFor(() => expect(names()).toEqual(["Zzq Asha", "Zzq Bina"]));
    tap("31");
    await waitFor(() => expect(names()).toEqual(["Zzq Asha"]));
    await pause();
    expect(mocks.dial).toHaveBeenCalledTimes(1);
  });

  it("C, D: marks the exact client and adds the walk-in for them after showing who they are", async () => {
    open();
    tap("8080312345");
    expect(await screen.findByText("Exact match")).toBeTruthy();
    await waitFor(() => expect(action("Continue").disabled).toBe(false));
    expect(mocks.lookup).toHaveBeenCalledWith("8080312345", expect.any(AbortSignal));
    fireEvent.click(action("Continue"));
    const chosen = screen.getByRole("region", { name: "Chosen client" });
    for (const text of ["Existing client", "Zzq Asha", "+91 80803 12345", "MKV-2345"]) expect(chosen.textContent).toContain(text);
    expect(mocks.client360).toHaveBeenCalledWith("MKV-2345");
    expect(mocks.register).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(action("Add walk-in")); });
    expect(mocks.register).toHaveBeenCalledWith(expect.objectContaining({ branch_id: "b1", client_name: "Zzq Asha", phone: "8080312345" }));
    expect(onRegistered).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith("/crm/v2/walk-in/0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4a");
  });

  it("shows a CRM V1 client's history too when the whole number is typed", async () => {
    const asha = person("918080312345", "Zzq Asha", { client_code: "MKC-2345" });
    // In CRM V1 the server names its own client database "main" (0566).
    mocks.lookup.mockResolvedValue({ q: "8080312345", phone: "918080312345", people: [{ ...asha, store: "main", city: asha.place, verify_status: null }] });
    open();
    tap("8080312345");
    await waitFor(() => expect(action("Continue").disabled).toBe(false));
    fireEvent.click(action("Continue"));
    expect(mocks.client360).toHaveBeenCalledWith("MKC-2345");
    expect(screen.getByRole("region", { name: "Chosen client" }).textContent).not.toContain("Main database");
  });

  it("chooses a client before the number is complete, and goes back with the number kept", async () => {
    open();
    tap("80803");
    fireEvent.click(await screen.findByRole("button", { name: /Zzq Bina/ }));
    expect(screen.getByRole("region", { name: "Chosen client" }).textContent).toContain("Zzq Bina");
    fireEvent.click(action("Back to the number"));
    expect(number().value).toBe("80803");
    expect(names()).toEqual(["Zzq Asha", "Zzq Bina"]);
  });

  it("E: a whole new number asks for a name; a part of one never adds anyone", async () => {
    open();
    tap("700000000");
    await waitFor(() => expect(screen.getByText(/No client's number starts with/)).toBeTruthy());
    expect(screen.queryByLabelText("Client name")).toBeNull();
    expect(action("Continue").disabled).toBe(true);
    tap("1");
    const name = await screen.findByLabelText("Client name");
    expect(action("Add walk-in").disabled).toBe(true);
    fireEvent.change(name, { target: { value: "Zzq New" } });
    await act(async () => { fireEvent.click(action("Add walk-in")); });
    expect(mocks.register).toHaveBeenCalledWith(expect.objectContaining({ client_name: "Zzq New", phone: "7000000001" }));
  });

  it("does not offer a new client for a number that cannot be a mobile", async () => {
    open();
    tap("1234567890");
    expect(await screen.findByText(/starts with 6, 7, 8 or 9/)).toBeTruthy();
    expect(screen.queryByLabelText("Client name")).toBeNull();
    expect(action("Continue").disabled).toBe(true);
  });

  it("F: clearing the number removes the matches; a delete brings back an answer already read", async () => {
    open();
    tap("80803");
    await waitFor(() => expect(names()).toHaveLength(2));
    fireEvent.click(action("Clear"));
    expect(number().value).toBe("");
    expect(names()).toEqual([]);
    tap("808031");
    await waitFor(() => expect(names()).toEqual(["Zzq Asha"]));
    fireEvent.change(number(), { target: { value: "80803 " } });
    await waitFor(() => expect(names()).toHaveLength(2));
    expect(mocks.dial).toHaveBeenCalledTimes(1);
  });

  it("G: an older, slower answer never replaces the newer one, and is cancelled", async () => {
    const waiting: Record<string, (page: DialPage) => void> = {}; const signals: Record<string, AbortSignal> = {};
    mocks.dial.mockImplementation((digits: string, _offset: number, signal: AbortSignal) => { signals[digits] = signal; return new Promise((resolve) => { waiting[digits] = resolve; }); });
    open();
    tap("808"); await pause();
    tap("1"); await pause();
    expect(signals["808"]!.aborted).toBe(true);
    await act(async () => { waiting["8081"]!(answer("8081")); });
    expect(names()).toEqual(["Zzq Chirag"]);
    await act(async () => { waiting["808"]!(answer("808")); });
    expect(names()).toEqual(["Zzq Chirag"]);
  });

  it("H: loads many matches a page at a time", async () => {
    mocks.dial.mockImplementation((digits: string, offset: number) => Promise.resolve(offset ? { digits, people: [everyone[1]!], total: 2, loaded: 2 } : { digits, people: [everyone[0]!], total: 2, loaded: 1 }));
    open();
    tap("80803");
    expect(await screen.findByText("1 of 2 matching clients")).toBeTruthy();
    await act(async () => { fireEvent.click(action("Show more")); });
    expect(mocks.dial).toHaveBeenLastCalledWith("80803", 1, expect.any(AbortSignal));
    expect(names()).toEqual(["Zzq Asha", "Zzq Bina"]);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("keeps the number as typed when the search fails, and tries again", async () => {
    mocks.dial.mockRejectedValueOnce(new Error("Too many customer searches"));
    open();
    tap("80803");
    expect(await screen.findByText(/Too many customer searches/)).toBeTruthy();
    expect(number().value).toBe("80803");
    fireEvent.click(screen.getByRole("button", { name: /again|retry/i }));
    await waitFor(() => expect(names()).toHaveLength(2));
  });

  it("a failed check of a whole number never offers a new client", async () => {
    mocks.lookup.mockRejectedValue(new Error("Offline"));
    open();
    tap("7000000001");
    expect(await screen.findByText(/Offline/)).toBeTruthy();
    expect(screen.queryByLabelText("Client name")).toBeNull();
  });

  it("opens the phone's own number keyboard, with no keys of its own", () => {
    open();
    expect(number().getAttribute("inputmode")).toBe("tel");
    expect(number().hasAttribute("data-autofocus")).toBe(true);
    expect(document.activeElement).toBe(number());
    for (const key of "0123456789") expect(screen.queryByRole("button", { name: key })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("takes typed and pasted numbers and ignores an 11th digit", () => {
    open();
    fireEvent.change(number(), { target: { value: "+91 91234 56789" } });
    expect(number().value).toBe("91234 56789");
    fireEvent.change(number(), { target: { value: "91234 567890" } });
    expect(number().value).toBe("91234 56789");
  });

  it("keeps the cursor where a digit in the middle is corrected", () => {
    open();
    fireEvent.change(number(), { target: { value: "9123456789" } });
    fireEvent.change(number(), { target: { value: "9134 56789", selectionStart: 2, selectionEnd: 2 } });
    expect([number().value, number().selectionStart]).toEqual(["91345 6789", 2]);
    // Backspace on the space between the two halves takes the digit before it.
    fireEvent.change(number(), { target: { value: "913456789", selectionStart: 5, selectionEnd: 5 } });
    expect([number().value, number().selectionStart]).toEqual(["91346 789", 4]);
  });

  it("sends the Client ID with a hidden number, so the server reads the real one", async () => {
    mocks.dial.mockResolvedValue(answer("80803", [person("••••••2345", "Zzq Asha")]));
    open();
    tap("80803");
    fireEvent.click(await screen.findByRole("button", { name: /Zzq Asha/ }));
    await act(async () => { fireEvent.click(action("Add walk-in")); });
    expect(mocks.register).toHaveBeenCalledWith(expect.objectContaining({ phone: "••••••2345", client_code: "MKV-2345" }));
  });

  it("swaps to the search by name and back, in the same dialog", () => {
    open({ find: <p>Search here</p> });
    fireEvent.click(action("Search by name or client ID"));
    expect(screen.getByText("Search here")).toBeTruthy();
    expect(screen.queryByLabelText("Mobile number")).toBeNull();
    fireEvent.click(action("Back to the number"));
    expect(document.activeElement).toBe(number());
  });

  it("asks before a second visit on the same day", async () => {
    mocks.register.mockResolvedValueOnce({ result: "needs_confirmation", confirmation_key: "k1", entries: [{ id: "0b6f2c1e-4a7d-4c55-9a51-2f8e0d1c3b4c", branch: "Bandra", client_name: "Zzq Asha", assigned_name: null, status: "pending", registered_at: "2026-12-10T05:00:00Z" }] });
    open({ origin: "o1" });
    tap("80803");
    fireEvent.click(await screen.findByRole("button", { name: /Zzq Asha/ }));
    await act(async () => { fireEvent.click(action("Add walk-in")); });
    const dialog = screen.getByRole("dialog", { name: "Create New Walk-in" });
    expect(within(dialog).getByText(/already in today's walk-ins/)).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(action("Add a separate visit")); });
    expect(mocks.register).toHaveBeenLastCalledWith(expect.objectContaining({ confirmation_key: "k1", origin_interaction_id: "o1" }));
  });
});
