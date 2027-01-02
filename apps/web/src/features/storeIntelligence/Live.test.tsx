// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeLive, type LiveAlert, type LiveChat, type LiveFeed, type LiveLine, type LiveSettings } from "@jewelos/core";
import { answerLiveAlert, confirmPerson, fetchLiveChat, fetchLiveNow, fetchLiveSettings, saveLiveSettings, sendLiveTest } from "@jewelos/data/recordingLive";
import { LiveSettingsPanel } from "./LiveSettings";
import { LiveChatView, LiveView } from "./LiveView";
import { parseSiRoute, siPath } from "./routes";

vi.mock("@jewelos/data/recordingLive", () => ({ answerLiveAlert: vi.fn(async () => undefined), confirmPerson: vi.fn(async () => undefined), fetchLiveChat: vi.fn(), fetchLiveNow: vi.fn(), fetchLiveSettings: vi.fn(), saveLiveSettings: vi.fn(async () => undefined), sendLiveTest: vi.fn(async () => undefined) }));
vi.mock("@jewelos/data", () => ({ WorkspaceError: class extends Error {}, AnalysisActionError: class extends Error {} }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ profile: null, access: null }) }));

const ID = "11111111-1111-4111-8111-111111111111";
const chat = (patch: Partial<LiveChat> = {}): LiveChat => ({ id: ID, employee_name: "Ravi", branch_name: "Bandra", started_at: "2027-01-01T10:30:00Z", state: "live", text: "on", alerts: 0, last_line: null, ...patch });
const line = (n: number, patch: Partial<LiveLine> = {}): LiveLine => ({ n, start_ms: n * 4000, speaker: "unknown", language: "hi-IN", raw_text: `शब्द ${n}`, display_text: null, translation_en: null, ...patch });
const alert = (patch: Partial<LiveAlert> = {}): LiveAlert => ({ id: "al1", title: "Price worry not answered", at_ms: 8000, quote: "It is too expensive.", advice: "Show a lighter set now.", created_at: "2027-01-01T10:31:00Z", answer: null, answered_by: null, ...patch });
const feed = (patch: Partial<LiveFeed> = {}): LiveFeed => ({ chat: chat(), rev: 2, lines: [line(1), line(2)], alerts: [], ...patch });

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Live", () => {
  it("has an address for all chats and for one, which the alert on the phone opens", () => {
    expect(parseSiRoute(siPath.live(), "").view).toBe("live");
    expect(parseSiRoute(siPath.live(ID), "")).toMatchObject({ view: "live", sessionId: ID });
    expect(parseSiRoute("/sales-recording/live/else", "")).toMatchObject({ view: "live" });
    expect(parseSiRoute("/sales-recording/live/else", "").sessionId).toBeUndefined();
  });
  it("lists what is going on, with the last words and the alerts, and opens one", async () => {
    vi.mocked(fetchLiveNow).mockResolvedValue({ live_on: true, chats: [chat({ alerts: 2, last_line: { speaker: "customer", text: "We will think about it." } })] });
    const navigate = vi.fn(); render(<LiveView navigate={navigate} />);
    const row = await screen.findByRole("button", { name: /Ravi/ });
    expect(row.textContent).toContain("We will think about it."); expect(row.textContent).toContain("2 alerts"); expect(row.textContent).toContain("Live");
    fireEvent.click(row); expect(navigate).toHaveBeenCalledWith(`/sales-recording/live/${ID}`);
  });
  it("says so when nobody is recording and when live text is off", async () => {
    vi.mocked(fetchLiveNow).mockResolvedValue({ live_on: false, chats: [] });
    render(<LiveView navigate={vi.fn()} />);
    expect(await screen.findByText("No chat is going on")).toBeTruthy(); expect(screen.getByText("Live text is switched off in Settings.")).toBeTruthy();
  });
  it("takes a newer form of a line and keeps the order", () => {
    const merged = mergeLive(feed(), feed({ rev: 5, lines: [line(3), line(1, { translation_en: "Word one" })] }));
    expect(merged.lines.map((l) => [l.n, l.translation_en])).toEqual([[1, "Word one"], [2, null], [3, null]]); expect(merged.rev).toBe(5);
  });
  it("shows new words by itself, asks only for what changed, and stops after the end", async () => {
    vi.useFakeTimers();
    vi.mocked(fetchLiveChat).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed({ rev: 4, lines: [line(2, { translation_en: "How much is this?", speaker: "customer" }), line(3)] }))
      .mockResolvedValueOnce(feed({ chat: chat({ state: "ended", text: "on" }), rev: 4, lines: [] })).mockResolvedValue(feed({ chat: chat({ state: "ended", text: "off" }), rev: 4, lines: [] }));
    const navigate = vi.fn(); render(<LiveChatView navigate={navigate} sessionId={ID} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("शब्द 2")).toBeTruthy();                       // The words first, English when it is there.
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(vi.mocked(fetchLiveChat).mock.calls).toEqual([[ID, 0], [ID, 2]]);
    const second = screen.getByText("How much is this?").closest("li")!;
    expect(within(second).getByText("Customer")).toBeTruthy(); expect(within(second).getByText("Hindi")).toBeTruthy(); expect(screen.getByText("शब्द 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Original" })); expect(screen.getByText("शब्द 2")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    fireEvent.click(screen.getByRole("button", { name: "Open chat" })); expect(navigate).toHaveBeenCalledWith(`/sales-recording/conversations/${ID}`);
    const asked = vi.mocked(fetchLiveChat).mock.calls.length; expect(asked).toBe(4);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(vi.mocked(fetchLiveChat).mock.calls).toHaveLength(asked);
  });
  it("shows an alert with the words and what to do, and says who is going", async () => {
    vi.mocked(fetchLiveChat).mockResolvedValueOnce(feed({ alerts: [alert()] })).mockResolvedValue(feed({ lines: [], alerts: [alert({ answer: "taken", answered_by: "Meera" })] }));
    render(<LiveChatView navigate={vi.fn()} sessionId={ID} />);
    const list = await screen.findByRole("list", { name: "Alerts" });
    expect(list.textContent).toContain("Price worry not answered"); expect(list.textContent).toContain("“It is too expensive.”"); expect(list.textContent).toContain("Show a lighter set now.");
    fireEvent.click(within(list).getByRole("button", { name: "I’m on it" }));
    await waitFor(() => expect(list.textContent).toContain("Meera: on it")); expect(answerLiveAlert).toHaveBeenCalledWith("al1", "taken");
    expect(within(list).queryByRole("button")).toBeNull();
  });
  it("names everybody: the salesperson, a colleague, Customer 1 and 2, and who decides", async () => {
    const said = [line(1, { speaker: "employee", person: 1 }), line(2, { speaker: "customer", person: 1 }), line(3, { speaker: "customer", person: 2 }), line(4, { speaker: "employee", person: 2 }), line(5, { speaker: "customer", person: null }), line(6)];
    const people = [{ person: 1, name: "Ramesh", confirmed: false, quote: "I am Ramesh" }];
    vi.mocked(fetchLiveChat).mockResolvedValueOnce(feed({ lines: said, people, decides: { who: "person", person: 2, quote: "I settle the budget" } }))
      .mockResolvedValue(feed({ lines: [], people: [{ ...people[0]!, confirmed: true }], decides: { who: "absent", person: null, quote: "My husband will decide" } }));
    render(<LiveChatView navigate={vi.fn()} sessionId={ID} />); await screen.findByText("Decides: Customer 2");
    const names = () => within(screen.getByText("शब्द 1").closest("ol")!).getAllByRole("listitem").map((li) => li.querySelector("span.font-bold")!.textContent);
    expect(names()).toEqual(["Ravi", "Customer 1", "Customer 2", "Colleague", "Customer", "Not sure who"]);
    expect(screen.getByText("Ramesh?")).toBeTruthy(); expect(screen.getByText("“I am Ramesh”")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes, Ramesh" })); await waitFor(() => expect(confirmPerson).toHaveBeenCalledWith(ID, 1, "Ramesh", true));
    await waitFor(() => expect(names()[1]).toBe("Ramesh")); expect(screen.queryByText("Ramesh?")).toBeNull(); expect(screen.getByText("Decides: Somebody who is not here")).toBeTruthy();
  });
  it("says plainly that there is no live text, and that the recording goes on", async () => {
    vi.mocked(fetchLiveChat).mockResolvedValue(feed({ chat: chat({ text: "speech_no_credit" }), lines: [] }));
    render(<LiveChatView navigate={vi.fn()} sessionId={ID} />);
    expect(await screen.findByText(/no credit left.*still being recorded/)).toBeTruthy();
  });
});

describe("Live settings", () => {
  const settings = (patch: Partial<LiveSettings> = {}): LiveSettings => ({ can_configure: true, live_enabled: false, live_alerts: true, live_final: false, live_to_store: true, kinds: [{ kind: "price", title: "Price worry not answered", on: true }, { kind: "rude", title: "Customer is not treated well", on: false }],
    people: [], stores: [{ name: "BANDRA", people: ["Meera"] }, { name: "ANDHERI", people: [] }], choices: [{ id: "u1", name: "Meera" }, { id: "u2", name: "Sreejith" }], ...patch });
  it("names who is told about each store, and nobody in red", async () => {
    vi.mocked(fetchLiveSettings).mockResolvedValue(settings()); render(<LiveSettingsPanel onSaved={vi.fn()} />);
    expect((await screen.findByText("Told about BANDRA")).parentElement!.textContent).toContain("Meera");
    expect(within(screen.getByText("Told about ANDHERI").parentElement!).getByText("Nobody").className).toContain("text-danger");
  });
  it("saves what was chosen", async () => {
    vi.mocked(fetchLiveSettings).mockResolvedValue(settings()); const onSaved = vi.fn(); render(<LiveSettingsPanel onSaved={onSaved} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    for (const name of ["Live text while a chat goes on", "Customer is not treated well", "The manager and the Directors of the store", "Sreejith"]) fireEvent.click(screen.getByRole("checkbox", { name }));
    fireEvent.click(screen.getByRole("radio", { name: /Use the live text/ })); fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveLiveSettings).toHaveBeenCalledWith({ enabled: true, alerts: true, kinds: ["price", "rude"], toStore: false, people: ["u2"], final: true });
  });
  it("offers no change to others, and everybody a test alert", async () => {
    vi.mocked(fetchLiveSettings).mockResolvedValue(settings({ can_configure: false, choices: null })); const onSaved = vi.fn(); render(<LiveSettingsPanel onSaved={onSaved} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send me a test alert" })); await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sendLiveTest).toHaveBeenCalled(); expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  });
});
