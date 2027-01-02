// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeLive, type LiveAlert, type LiveChat, type LiveFeed, type LiveGroup, type LiveLine, type LiveNow, type LiveSettings, type SiMe } from "@jewelos/core";
import { answerLiveAlert, confirmPerson, fetchLiveChat, fetchLiveSettings, fetchPastAlerts, saveLivePhone, saveLiveSettings, saveMyAlerts, sendLiveTest, stepIn } from "@jewelos/data/recordingLive";
import { AlertGroups } from "./AlertGroups";
import { LiveSettingsPanel } from "./LiveSettings";
import { LiveChatView, LiveView } from "./LiveView";
import { parseSiRoute, siPath } from "./routes";

vi.mock("@jewelos/data/recordingLive", () => ({ answerLiveAlert: vi.fn(async () => undefined), confirmPerson: vi.fn(async () => undefined), fetchLiveChat: vi.fn(), fetchLiveSettings: vi.fn(), fetchPastAlerts: vi.fn(async () => ({ days: 7, total: 0, answered: 0, not_useful: 0, middle_seconds: null, rows: [] })), saveMyAlerts: vi.fn(async () => undefined), saveLivePhone: vi.fn(async () => undefined), stepIn: vi.fn(async () => 2), saveLiveSettings: vi.fn(async () => undefined), sendLiveTest: vi.fn(async () => undefined) }));
vi.mock("@jewelos/data", () => ({ WorkspaceError: class extends Error {}, AnalysisActionError: class extends Error {} }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ profile: null, access: null }) }));

const ID = "11111111-1111-4111-8111-111111111111";
const chat = (patch: Partial<LiveChat> = {}): LiveChat => ({ id: ID, employee_name: "Ravi", branch_name: "Bandra", started_at: "2027-01-01T10:30:00Z", state: "live", text: "on", alerts: 0, last_line: null, ...patch });
const line = (n: number, patch: Partial<LiveLine> = {}): LiveLine => ({ n, start_ms: n * 4000, speaker: "unknown", language: "hi-IN", raw_text: `शब्द ${n}`, display_text: null, translation_en: null, ...patch });
const alert = (patch: Partial<LiveAlert> = {}): LiveAlert => ({ id: "al1", title: "Price worry not answered", at_ms: 8000, quote: "It is too expensive.", advice: "Show a lighter set now.", created_at: "2027-01-01T10:31:00Z", answer: null, answered_by: null, ...patch });
const feed = (patch: Partial<LiveFeed> = {}): LiveFeed => ({ chat: chat(), rev: 2, lines: [line(1), line(2)], alerts: [], ...patch });

const group = (patch: Partial<LiveGroup> = {}): LiveGroup => ({ client: null, open: 1, at_risk: false, going: null, list: [alert()], ...patch });
const me = (patch: Partial<SiMe> = {}) => ({ data: { reviewer: true, live: true, asked: false, told: true, muted_until: null, ...patch }, error: null, errorKind: null, loading: false, reload: vi.fn() });
const now = (data: LiveNow) => ({ data, error: null, errorKind: null, loading: false, reload: vi.fn() });

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Live", () => {
  it("has an address for all chats and for one, which the alert on the phone opens", () => {
    expect(parseSiRoute(siPath.live(), "").view).toBe("live");
    expect(parseSiRoute(siPath.live(ID), "")).toMatchObject({ view: "live", sessionId: ID });
    expect(parseSiRoute("/sales-recording/live/else", "")).toMatchObject({ view: "live" });
    expect(parseSiRoute("/sales-recording/live/else", "").sessionId).toBeUndefined();
  });
  it("lists what is going on, with the last words, and opens one", () => {
    const navigate = vi.fn(); render(<LiveView me={me()} live={now({ live_on: true, chats: [chat({ last_line: { speaker: "customer", text: "We will think about it." } })] })} navigate={navigate} />);
    expect(screen.getByText("No client needs you now")).toBeTruthy(); const row = screen.getByRole("button", { name: /Ravi/ });
    expect(row.textContent).toContain("We will think about it."); expect(row.textContent).toContain("Live");
    fireEvent.click(row); expect(navigate).toHaveBeenCalledWith(`/sales-recording/live/${ID}`);
  });
  it("says so when nobody is recording and when live text is off", () => {
    render(<LiveView me={me()} live={now({ live_on: false, chats: [] })} navigate={vi.fn()} />);
    expect(screen.getByText("No chat is going on")).toBeTruthy(); expect(screen.getByText("Live text is switched off in Settings.")).toBeTruthy();
  });
  it("lists a chat once: with its alerts, or as going on", () => {
    render(<LiveView live={now({ live_on: true, chats: [chat({ group: group({ client: "Anita Test" }) }), chat({ id: "c2", employee_name: "Priya" })] })} me={me()} navigate={vi.fn()} />);
    expect(screen.getByRole("article", { name: "Anita Test" })).toBeTruthy(); expect(screen.getAllByText(/Ravi/)).toHaveLength(1); expect(screen.getByRole("button", { name: /Priya/ })).toBeTruthy();
  });
  it("lets a person silence their own alerts, or ask for them, and nobody else's", async () => {
    const mine = me(); const { rerender } = render(<LiveView live={now({ live_on: true, chats: [] })} me={mine} navigate={vi.fn()} />);
    const select = () => screen.getByLabelText<HTMLSelectElement>("My alerts"); const names = () => [...select().options].map((option) => option.textContent);
    expect(names()).toEqual(["My alerts: on", "Silent for 1 hour", "Silent until 9 am"]);
    fireEvent.change(select(), { target: { value: "day" } }); await waitFor(() => expect(mine.reload).toHaveBeenCalled()); expect(saveMyAlerts).toHaveBeenLastCalledWith(false, expect.stringMatching(/T09:00:00\+05:30$/));
    rerender(<LiveView live={now({ live_on: true, chats: [] })} me={me({ told: false })} navigate={vi.fn()} />); expect(names()).toEqual(["My alerts: on", "My alerts: off"]); expect(select().value).toBe("off");
    fireEvent.change(select(), { target: { value: "on" } }); await waitFor(() => expect(saveMyAlerts).toHaveBeenLastCalledWith(true, null));
  });
  it("shows what became of past alerts, and no figure from too few", async () => {
    vi.mocked(fetchPastAlerts).mockResolvedValueOnce({ days: 7, total: 2, answered: 1, not_useful: 0, middle_seconds: null, rows: [{ id: "p1", session_id: ID, title: "May leave", serious: true, created_at: "2027-01-01T10:31:00Z", employee_name: "Ravi", branch_name: "Bandra", answer: "taken", answered_by: "Meera", seconds: 40, outcome: "converted" },
      { id: "p2", session_id: ID, title: "Price worry", serious: false, created_at: "2027-01-01T10:31:00Z", employee_name: "Ravi", branch_name: "Bandra", answer: null, answered_by: null, seconds: null, outcome: null }] });
    const navigate = vi.fn(); render(<LiveView live={now({ live_on: true, chats: [] })} me={me()} navigate={navigate} />);
    const first = await screen.findByRole("button", { name: /May leave/ }); expect(first.textContent).toContain("Meera went after 40 s"); expect(first.textContent).toContain("Converted"); expect(screen.getByRole("button", { name: /Price worry/ }).textContent).toContain("Nobody went"); expect(screen.getByText("Too few")).toBeTruthy();
    fireEvent.click(first); expect(navigate).toHaveBeenCalledWith(`/sales-recording/conversations/${ID}`);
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
  it("shows an alert on the chat's own page, and one person answers all of it", async () => {
    vi.mocked(fetchLiveChat).mockResolvedValueOnce(feed({ alerts: [alert()], chat: chat({ group: group({ at_risk: true }) }) })).mockResolvedValue(feed({ lines: [], alerts: [alert()], chat: chat({ group: group({ open: 0, going: "Meera", list: [alert({ answer: "taken", answered_by: "Meera" })] }) }) }));
    render(<LiveChatView navigate={vi.fn()} sessionId={ID} />); const box = await screen.findByRole("region", { name: "Alerts" });
    for (const words of ["Customer 1 with Ravi", "Price worry not answered", "“It is too expensive.”", "Show a lighter set now.", "Sale at risk"]) expect(box.textContent).toContain(words);
    fireEvent.click(within(box).getByRole("button", { name: "Step in" })); await waitFor(() => expect(box.textContent).toContain("Meera is going")); expect(stepIn).toHaveBeenCalledWith(ID);
    expect(within(box).queryByRole("button", { name: "Step in" })).toBeNull(); expect(box.textContent).not.toContain("too expensive");
    fireEvent.click(within(box).getByRole("button", { name: "1 answered" })); expect(box.textContent).toContain("Meera: going");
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

describe("Alerts of several chats", () => {
  const chats = [
    chat({ id: "c1", employee_name: "Priya", group: group({ open: 1 }) }),
    chat({ id: "c2", employee_name: "Ravi", group: group({ client: "Anita Test", at_risk: true, open: 3, decides: { who: "person", person: 1, quote: "q" }, list: [alert({ id: "a", serious: true, title: "May leave" }), alert({ id: "b" }), alert({ id: "c", quote: "Third one" })] }) }),
    chat({ id: "c3", employee_name: "Priya", group: group({ open: 0, list: [alert({ answer: "not_useful" })] }) }), chat({ id: "c4", employee_name: "Dev", group: group({ open: 0, list: [] }) }) ];
  it("opens the most urgent client, folds the others, and never mixes two clients without a name", () => {
    const onOpen = vi.fn(); render(<AlertGroups chats={chats} onChanged={vi.fn()} onOpen={onOpen} />);
    expect(screen.getByRole("heading", { name: "2 clients need you" })).toBeTruthy(); const first = screen.getByRole("article", { name: "Anita Test" });
    expect(first.textContent).toContain("With Ravi · Bandra"); expect(first.textContent).toContain("Decides: Customer 1"); expect(first.textContent).not.toContain("Third one");
    fireEvent.click(within(first).getByRole("button", { name: "1 more alert" })); expect(first.textContent).toContain("Third one");
    expect(screen.queryByText(/Dev/)).toBeNull(); fireEvent.click(screen.getAllByRole("button", { name: /Customer 1 with Priya/ })[0]!);
    expect(screen.getByRole("article", { name: "Customer 1 with Priya" }).textContent).not.toContain("Step in"); expect(screen.queryByRole("article", { name: "Anita Test" })).toBeNull();
  });
  it("goes to the chat after Step in, and says so when that was refused", async () => {
    const onOpen = vi.fn(); render(<AlertGroups chats={chats} onChanged={vi.fn()} onOpen={onOpen} />);
    vi.mocked(stepIn).mockRejectedValueOnce(new Error("The chat is over.")); fireEvent.click(screen.getByRole("button", { name: "Step in" })); expect((await screen.findByRole("alert")).textContent).toBe("The chat is over."); expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Step in" })); await waitFor(() => expect(onOpen).toHaveBeenCalledWith("c2"));
  });
  it("puts the chats of one salesperson together, and hides one useless alert only", async () => {
    render(<AlertGroups chats={chats} onChanged={vi.fn()} onOpen={vi.fn()} />); fireEvent.click(screen.getByRole("button", { name: "By salesperson" }));
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Ravi · 3 open", "Priya · 1 open"]);
    fireEvent.click(screen.getAllByRole("button", { name: "Not useful" })[0]!); await waitFor(() => expect(answerLiveAlert).toHaveBeenCalledWith("a", "not_useful")); expect(stepIn).not.toHaveBeenCalled();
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
    for (const name of ["Live text while a chat goes on", "Customer is not treated well"]) fireEvent.click(screen.getByRole("checkbox", { name }));
    fireEvent.click(screen.getByRole("radio", { name: /Use the live text/ })); fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(saveLiveSettings).toHaveBeenCalledWith({ enabled: true, alerts: true, kinds: ["price", "rude"], toStore: true, people: [], final: true });
  });
  it("shows how fast alerts are, never a figure from too few, and keeps names off a locked phone until chosen", async () => {
    vi.mocked(fetchLiveSettings).mockResolvedValue(settings({ lock_names: false, left_out_on_phone: false, speed: [{ part: "all", n: 9, middle_ms: 4200, slow_ms: 8100 }, { part: "phone", n: 2, middle_ms: null, slow_ms: null }] }));
    render(<LiveSettingsPanel onSaved={vi.fn()} />); expect((await screen.findByText("Words to phone")).parentElement!.textContent).toContain("4.2 s, slowest 8.1 s"); expect(screen.getByText("Alert to phone").parentElement!.textContent).toContain("Too few");
    fireEvent.click(screen.getByRole("button", { name: "Change" })); fireEvent.click(screen.getByRole("checkbox", { name: /locked phone/ })); fireEvent.click(screen.getByRole("button", { name: "Save" })); await waitFor(() => expect(saveLivePhone).toHaveBeenCalledWith(true, false));
  });
  it("offers no change to others, and everybody a test alert", async () => {
    vi.mocked(fetchLiveSettings).mockResolvedValue(settings({ can_configure: false, choices: null })); const onSaved = vi.fn(); render(<LiveSettingsPanel onSaved={onSaved} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send me a test alert" })); await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sendLiveTest).toHaveBeenCalled(); expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  });
});
