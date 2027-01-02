// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionItem, AnalysisSnapshot, ConversationCard, SalesAnalysisOutput, StoredSalesAnalysis } from "@jewelos/core";
import {
  correctTranscript, createFollowUp, deleteConversation, fetchActionItems, fetchAnalysisSnapshot, fetchChatPage, fetchAiCosts, fetchConversationCard, fetchDeviceOverview, fetchEvidenceAudio, fetchToday, fetchWorkspaceSettings,
  markActionDone, nameVoices, rateCoachingNote, requestRescore, reviewAnalysis, setChatOutcome, WorkspaceError,
} from "@jewelos/data";
import { fetchDay, fetchSiMe } from "@jewelos/data/recordingLive";
import { StoreIntelligencePage } from "@/pages/StoreIntelligencePage";
import { ActionsView } from "./ActionsView";
import { ChatDetail } from "./ChatDetail";
import { ChatsView } from "./ChatsView";
import { DevicesView } from "./DevicesView";
import { HomeView } from "./HomeView";
import { RecordFlow } from "./RecordFlow";
import { SettingsView } from "./SettingsView";
import { chatNeighbours, parseSiRoute, rememberChats } from "./routes";

const auth = vi.hoisted(() => ({ role: "staff", perms: new Set<string>() }));
const rec = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ profile: { id: "me", employee_name: "Asha" }, access: { effectiveRole: auth.role, perms: auth.perms } }) }));
vi.mock("@jewelos/core", async (original) => {
  const actual = await original<typeof import("@jewelos/core")>();
  return { ...actual, hasPermission: (access: { perms: Set<string> } | null, key: string) => Boolean(access?.perms.has(key)) };
});
vi.mock("@/features/recording/useRecorder", () => ({ useRecorder: () => rec.value }));
vi.mock("@jewelos/data/recordingAnalytics", () => ({ fetchSiAnalytics: vi.fn(() => new Promise(() => undefined)), fetchSiOptions: vi.fn(async () => ({ branches: [], employees: [] })), fetchSiSessions: vi.fn() }));
vi.mock("@jewelos/data/recordingLive", () => ({ fetchChatPeople: vi.fn(async () => ({ people: [], decides: null })), confirmPerson: vi.fn(), fetchDeviceEvents: vi.fn(async () => [{ at: 1767340000000, code: "continue" }, { at: 1767340001000, code: "audio_busy" }]), fetchSiMe: vi.fn(async () => null), fetchDay: vi.fn(async () => []), fetchLiveNow: vi.fn(), fetchLiveChat: vi.fn(), answerLiveAlert: vi.fn(), fetchLiveSettings: vi.fn(), saveLiveSettings: vi.fn(), sendLiveTest: vi.fn() }));
vi.mock("@jewelos/data", () => {
  class AnalysisActionError extends Error {}
  class WorkspaceError extends Error { constructor(message: string, readonly kind = "unavailable") { super(message); } }
  return {
    AnalysisActionError, WorkspaceError, CHATS_PER_PAGE: 20, DOWNLOAD_MAX_MS: 3_300_000,
    fetchToday: vi.fn(), fetchChatPage: vi.fn(), fetchConversationCard: vi.fn(), fetchAnalysisSnapshot: vi.fn(), fetchActionItems: vi.fn(), fetchDeviceOverview: vi.fn(),
    fetchEvidenceAudio: vi.fn(async () => ({ url: "blob:clip", clipStartMs: 58000 })), downloadConversationAudio: vi.fn(), recordingSnapshot: vi.fn(async () => ({ session: {}, segments: [], alerts: [] })),
    reviewAnalysis: vi.fn(), requestRescore: vi.fn(async () => ({ alreadyRequested: false })), requestReprocess: vi.fn(), correctTranscript: vi.fn(), nameVoices: vi.fn(async () => undefined), fetchAiCosts: vi.fn(async () => ({ total_inr: null, parts: [] })),
    setChatOutcome: vi.fn(async () => undefined), rateCoachingNote: vi.fn(async () => undefined), markActionDone: vi.fn(async () => undefined), deleteConversation: vi.fn(async () => undefined), nameRecordingDevice: vi.fn(),
    fetchWorkspaceSettings: vi.fn(() => new Promise(() => undefined)), createFollowUp: vi.fn(async () => ({ followUpId: "f1", taskId: "t1", fmsInstanceId: null, fmsReference: null, alreadyCreated: false })),
    fetchFollowUpOptions: vi.fn(async () => ({ owners: [{ id: "me", name: "Asha", is_salesperson: true }, { id: "boss", name: "Meera", is_salesperson: false }], supervisors: [], flows: [] })),
  };
});

const recorder = (patch: Record<string, unknown> = {}) => ({
  state: "idle", elapsedMs: 0, level: 0, queuedBytes: 0, network: "connected", captureError: null, activeId: null, isNative: false, starting: false, unreadable: false,
  supported: true, canControl: true, busy: false, error: null, start: vi.fn(async () => "s1"), control: vi.fn(), retry: vi.fn(), ...patch,
});
const today = (patch: Record<string, unknown> = {}) => ({
  pilot_enabled: true, has_capture_permission: true, can_record: true, analysis_enabled: true, retention_days: 7, consent_version: "pilot-v1", is_reviewer: false,
  today: { total: 0, recording: 0, saving: 0, processing: 0, ready: 0, needs_attention: 0, recorded_ms: 0 }, recent: [],
  coaching: { reviewed: 0, average_score: null, strength: null, focus: null, tip: null }, next_actions: [], review_queue: null, ...patch,
});
const ID = "11111111-1111-4111-8111-111111111111";
const card = (patch: Partial<ConversationCard> = {}): ConversationCard => ({
  id: ID, employee_id: "me", employee_name: "Asha", branch_name: "Store", created_at: "2026-11-05T06:00:00Z", capture_ended_at: "2026-11-05T06:04:00Z", status: "ready", stage: "ready",
  error_reason: null, expires_at: "2099-01-01T00:00:00Z", retention_expired: false, duration_ms: 240_000, transcript_ready: true, awaiting_review: false, outcome: "follow_up", outcome_source: "ai", outcome_by: null,
  analysis: { id: "a1", status: "scored", review_state: null, score: 76, manager_scored: false, title: "Bridal set", summary: "Bridal enquiry.", tip: "Call on Friday.", visit: "first_visit", buying_for: null, occasion: "wedding", products: ["Necklace"], stock_gap: null, blocker: "Price", action_count: 1, status_reasons: [] },
  is_reviewer: true, is_own: false, my_notes: {}, ...patch,
});
const seg = (id: string, start: number, speaker: "employee" | "customer" | "unknown", raw: string) => ({
  segment_id: id, ordinal: start, source_sequence: 0, source_offset_ms: 0, start_ms: start * 1000, end_ms: start * 1000 + 900, speaker, speaker_confidence: null,
  speaker_source: "diarization" as const, language: "hi", raw_text: raw, display_text: null, translation_en: null, stt_confidence: 0.9,
});
const no = { detected: false, confidence: 0.8, reason: "Not observed.", evidence: [] };
const said = [{ segment_id: "s2", quote: "bridal necklace" }];
const output: SalesAnalysisOutput = {
  title: "Bridal set", tip: "Call on Friday.", summary: "Bridal enquiry.", key_points: [], product_interests: [{ text: "Bridal necklace", evidence: said }], customer_requirements: { budget: null, occasion: null, requirements: [] },
  customer: { visit: { value: "first_visit", text: "First time", evidence: said }, buying_for: null, occasion: { value: "wedding", text: "Wedding", evidence: said }, how_found: null },
  customer_questions: [{ text: "Is it hallmarked?", evidence: said }], customer_concerns: [], competitor_mentions: [], purchase_blockers: [{ text: "Above the budget", evidence: said }],
  coaching_strengths: [], coaching_gaps: [], coaching_interventions: [], policy_findings: [], analyzer_confidence: 0.8,
  checks: [{ area: "greeting_sop", key: "budget_asked", label: "Asked the budget", rating: 2, gap: "Never asked the budget.", coach: "Ask for a range early.", evidence: said },
    { area: "greeting_sop", key: "farewell", label: "Polite goodbye", rating: 5, gap: "No goodbye.", coach: null, evidence: [] }],
  next_best_actions: [{ action: "Call back with designs", reason: "Asked for options", evidence: [], channel: "call", timing: "today" }],
  signals: { objection: no, price_concern: no, stock_gap: no, competitor_mention: no, customer_questions: no, conversion_signal: no, next_step: no, drop_off: no, upsell_opportunity: no,
    sales_outcome: { value: "follow_up", confidence: 0.8, reason: "Visit.", evidence: said } },
};
const analysis: StoredSalesAnalysis = {
  id: "a1", transcript_revision_id: "r1", rubric_version_id: "rb", rubric_version: 1, sop_version_id: null, sop_version: null, job_version: "mk-sales-v1",
  analyzer_provider: "p", analyzer_model: "model-1", prompt_version: "mk-sales-prompt-v2", fallback_used: false, fallback_reason: null,
  status: "scored", status_reasons: [], raw_total: 76, assessed_weight: 75, supersedes_id: null, created_at: "2026-11-05T10:00:00Z", review_state: null, reviews: [],
  quality: { words: 60, spoken_segments: 6, mean_stt_confidence: 0.9, unknown_speaker_share: 0.1 }, output,
  dimensions: [{ dimension_key: "greeting_sop", label: "Greeting & SOP", configured_weight: 15, effective_weight: 20, points: 16, status: "assessed", rating: 8, reason: "Warm welcome.", evidence: [{ segment_id: "s1", quote: "aapka swagat hai" }] }],
};
const snapshot = (over: Partial<AnalysisSnapshot> = {}): AnalysisSnapshot => ({
  session_id: ID, is_reviewer: true, revision_id: "r1", revisions: [{ id: "r1", revision: 1, source: "machine", base_revision_id: null, stt_provider: null, stt_model: null, diarization_provider: null, created_by: null, reason: null, created_at: "" }],
  segments: [seg("s1", 0, "employee", "aapka swagat hai"), seg("s2", 60, "customer", "mujhe bridal necklace chahiye")], analyses: [analysis], jobs: [], ...over,
});
const action = (patch: Partial<ActionItem> = {}): ActionItem => ({
  session_id: ID, created_at: "2026-11-05T06:00:00Z", employee_name: "Asha", branch_name: "Store", title: "Bridal set", analysis_id: "a1", action_index: 0, action: "Call back with designs", reason: "Asked for options",
  channel: "whatsapp", timing: "today", state: "open", marked: false, task_id: null, fms_instance_id: null, owner_name: null, due_at: null, ...patch,
});
const actionPage = (rows: readonly ActionItem[] = [action()]) => ({ is_reviewer: true, counts: { open: 1, assigned: 2, done: 3, overdue: 1 }, rows });
const chatPage = (rows: readonly ConversationCard[] = [card()], total = rows.length) => ({ rows, is_reviewer: true, summary: { total, average_score: 76, converted: 0, follow_up: 1, lost: 0, not_scored: 0 }, top: null });
const as = (role: string, ...perms: string[]) => { auth.role = role; auth.perms = new Set(perms); };

beforeEach(() => {
  as("manager", "recording.review"); rec.value = recorder(); Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  vi.mocked(fetchToday).mockResolvedValue(today() as never); vi.mocked(fetchConversationCard).mockResolvedValue(card()); vi.mocked(fetchAnalysisSnapshot).mockResolvedValue(snapshot());
  vi.mocked(fetchActionItems).mockResolvedValue(actionPage()); vi.mocked(fetchChatPage).mockResolvedValue(chatPage());
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined); HTMLMediaElement.prototype.pause = vi.fn(); HTMLMediaElement.prototype.load = vi.fn(); URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Store Intelligence navigation", () => {
  it("shows a salesperson only their own pages, and keeps manager pages closed when opened by URL", async () => {
    as("staff", "recording.capture");
    render(<StoreIntelligencePage navigate={vi.fn()} path="/sales-recording/insights" search="" />);
    expect(within(screen.getByRole("navigation", { name: "Store Intelligence" })).getAllByRole("link").map((link) => link.textContent)).toEqual(["My performance", "My chats", "My follow-ups", "SOP"]);
    expect(await screen.findByRole("button", { name: "Start conversation" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Reports" })).toBeNull();
  });
  it("gives managers every page", () => {
    render(<StoreIntelligencePage navigate={vi.fn()} path="/sales-recording/insights" search="" />);
    expect(within(screen.getByRole("navigation", { name: "Store Intelligence" })).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Chats", "Follow-ups", "Team", "SOP", "Reports", "Devices", "Settings"]);
    expect(screen.getByRole("heading", { name: "Reports" })).toBeTruthy();
  });
  it("opens the store pages to a salesperson only when the server says that Users chose them", async () => {
    const links = () => within(screen.getByRole("navigation", { name: "Store Intelligence" })).getAllByRole("link").map((link) => link.textContent);
    as("staff", "recording.capture", "recording.review"); render(<StoreIntelligencePage navigate={vi.fn()} path="/sales-recording/team" search="" />); await waitFor(() => expect(fetchSiMe).toHaveBeenCalled()); expect(links()).not.toContain("Team");
    cleanup(); vi.mocked(fetchSiMe).mockResolvedValueOnce({ reviewer: true, live: false, asked: false, told: true, muted_until: null }); render(<StoreIntelligencePage navigate={vi.fn()} path="/sales-recording/team" search="" />);
    await waitFor(() => expect(links()).toContain("Team")); expect(screen.getByRole("heading", { name: "Team" })).toBeTruthy();
  });
  it("moves between tabs with arrow keys", () => {
    render(<StoreIntelligencePage navigate={vi.fn()} path="/sales-recording" search="" />);
    const links = within(screen.getByRole("navigation", { name: "Store Intelligence" })).getAllByRole("link");
    links[0]!.focus(); fireEvent.keyDown(links[0]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(links[1]);
  });
  it("still opens old Coaching links and old detail tabs", () => {
    expect(parseSiRoute("/sales-recording/coaching", "?range=7")).toMatchObject({ view: "team", insight: "coaching" });
    for (const [path, search, view, insight] of [["insights", "?view=coaching", "team", "coaching"], ["insights", "?view=rankings&period=week", "team", "rankings"], ["insights", "?view=leadership", "insights", "leadership"], ["insights", "", "insights", "sales"], ["team", "?view=sales", "team", "coaching"], ["devices", "", "devices", "sales"]] as const)
      expect(parseSiRoute(`/sales-recording/${path}`, search)).toMatchObject({ view, insight });
    expect(parseSiRoute(`/sales-recording/conversations/${ID}`, "?tab=transcript")).toMatchObject({ view: "conversation", sessionId: ID, tab: "transcript" });
    expect(parseSiRoute(`/sales-recording/conversations/${ID}`, "?tab=actions")).toMatchObject({ view: "conversation", tab: "review" });
    expect(parseSiRoute("/sales-recording/conversations/nope", "")).toMatchObject({ view: "conversations" });
  });
  it("steps through the chats last listed", () => {
    rememberChats(["a", "b", "c"]);
    expect([chatNeighbours("a"), chatNeighbours("b"), chatNeighbours("x")]).toEqual([{ previous: null, next: "b" }, { previous: "a", next: "c" }, { previous: null, next: null }]);
  });
});

describe("Recording flow", () => {
  const navigate = vi.fn();
  it("needs consent before Start, and explains blocked microphones and offline", async () => {
    render(<RecordFlow navigate={navigate} />);
    const start = screen.getByRole("button", { name: /Start recording/ }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    expect(screen.getByText("Asha")).toBeTruthy();
    expect(screen.getByText("Asha")).toBeTruthy(); expect(screen.queryByRole("combobox")).toBeNull(); // The salesperson is the one signed in.
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    expect(rec.value.start).toHaveBeenCalledWith();
    expect(screen.queryByText("Customer (optional)")).toBeNull();
  });
  it("refuses unsupported browsers without touching the microphone", () => {
    rec.value = recorder({ supported: false });
    render(<RecordFlow navigate={navigate} />);
    expect(screen.getByText(/This browser cannot record/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect((screen.getByRole("button", { name: /Start recording/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("says that the microphone is off and how much is saved while the rest is being sent", () => {
    rec.value = recorder({ state: "saving", activeId: "s1", queuedBytes: 32 * 20_000, elapsedMs: 65_000 });
    render(<RecordFlow navigate={navigate} />);
    expect(screen.getByRole("heading", { name: "Saving" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Saved" })).toBeNull();
    expect(screen.getByText("The microphone is off. The rest is being sent.")).toBeTruthy();
    expect(screen.getByText("0:45 of 1:05 saved")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try sending again" }));
    expect(rec.value.retry).toHaveBeenCalled();
  });
  it("shows Saved only once the server has the recording, and then lets the next one start", () => {
    rec.value = recorder({ state: "saving", activeId: "s1", elapsedMs: 65_000 });
    const page = render(<RecordFlow navigate={navigate} />);
    rec.value = recorder({ state: "processing", activeId: "s1", elapsedMs: 65_000 }); page.rerender(<RecordFlow navigate={navigate} />);
    expect(screen.getByRole("heading", { name: "Saved" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open this chat" }));
    expect(navigate).toHaveBeenCalledWith("/sales-recording/conversations/s1");
    fireEvent.click(screen.getByRole("button", { name: "Record another chat" }));
    expect(screen.getByRole("button", { name: /Start recording/ })).toBeTruthy();
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });
  it("opens ready for a new chat when the phone still remembers its last one", () => {
    rec.value = recorder({ state: "processing", activeId: "s1", elapsedMs: 378_000, isNative: true });
    render(<RecordFlow navigate={navigate} />);
    expect(screen.queryByRole("heading", { name: "Saved" })).toBeNull();
    expect(screen.getByText(/Your last recording \(6:18\) is saved/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Start recording/ })).toBeTruthy();
  });
  it("does not call it recording before the microphone is on", () => {
    rec.value = recorder({ starting: true });
    render(<RecordFlow navigate={navigate} />);
    expect(screen.getByRole("heading", { name: /Switching the microphone on/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Finish/ })).toBeNull();
  });
  it("offers Pause and Finish while recording and reports offline honestly", () => {
    rec.value = recorder({ state: "recording", activeId: "s1", network: "offline", elapsedMs: 42_000, queuedBytes: 32 * 30_000 });
    render(<RecordFlow navigate={navigate} />);
    expect(screen.getByRole("heading", { name: "Recording" })).toBeTruthy();
    expect(screen.getByText(/The microphone is on. There is no connection: carry on/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Pause/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Finish and save/ }));
    expect(rec.value.control).toHaveBeenCalledWith("stop");
  });
  it("says why it stopped, that the microphone is off, and what can be done", () => {
    rec.value = recorder({ state: "needs_attention", activeId: "s1", elapsedMs: 42_000, captureError: "A call or another app took the microphone, or JewelOS was closed." });
    render(<RecordFlow navigate={navigate} />);
    expect(screen.getByRole("heading", { name: "Recording stopped" })).toBeTruthy();
    expect(screen.getByText(/took the microphone/)).toBeTruthy(); expect(screen.getByText("All of it is saved")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ })); expect(rec.value.control).toHaveBeenCalledWith("resume");
  });
});

describe("Home", () => {
  it("shows today by store and person, and who has no chat yet", async () => {
    const person = (id: string, name: string, branch: string, chats: number, more = {}) => ({ id, name, branch_id: branch, branch_name: `Store ${branch}`, chats, converted: 0, follow_up: 0, lost: 0, recording: false, recorded_ms: 0, ...more });
    vi.mocked(fetchDay).mockResolvedValueOnce([person("p1", "Asha", "A", 3, { converted: 2, recording: true }), person("p2", "Ravi", "B", 1), person("p3", "Dev", "B", 0)]);
    const navigate = vi.fn(); render(<HomeView canRecordUi isReviewer navigate={navigate} />);
    const row = within(await screen.findByRole("list", { name: "People today" })).getByRole("button", { name: /Asha/ }); expect(row.textContent).toContain("Recording"); expect(row.textContent).toContain("2 converted"); expect(screen.getByText("No chat yet: 1")).toBeTruthy(); expect(screen.getByText("Dev")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("list", { name: "Stores today" })).getByRole("button", { name: /Store A/ })); expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/conversations\?store=A&from=([-\d]+)&to=\1$/));
  });
  it("leads to Live, and repeats nothing of it", async () => {
    const chat = { id: "c", employee_name: "Ravi", branch_name: "Bandra", started_at: "2027-01-01T10:30:00Z", state: "live", text: "on", alerts: 1, last_line: null, group: { client: "Anita Test", open: 1, at_risk: true, going: null, list: [{ id: "a", title: "May leave", quote: "q", advice: "x", at_ms: 1, created_at: "2027-01-01T10:31:00Z", answer: null, answered_by: null }] } } as const;
    const navigate = vi.fn(); render(<HomeView canRecordUi={false} isReviewer live={{ data: { live_on: true, chats: [chat] }, error: null, errorKind: null, loading: false, reload: vi.fn() }} navigate={navigate} />);
    expect(await screen.findByRole("heading", { name: "1 client needs you" })).toBeTruthy(); expect(screen.queryByText(/Anita Test/)).toBeNull(); fireEvent.click(screen.getByRole("button", { name: "Open Live" })); expect(navigate).toHaveBeenCalledWith("/sales-recording/live");
  });
  it("gives a salesperson the own progress and nobody else's", async () => {
    vi.mocked(fetchToday).mockResolvedValue(today({ coaching: { reviewed: 6, average_score: 71, strength: { label: "Greeting", average: 8.2 }, focus: { label: "Closing", average: 4.1 }, tip: null } }) as never);
    render(<HomeView canRecordUi isReviewer={false} navigate={vi.fn()} />); expect(await screen.findByText("My average score")).toBeTruthy(); expect(screen.getByText("Closing")).toBeTruthy(); expect(screen.queryByText("People today")).toBeNull(); expect(fetchDay).not.toHaveBeenCalled();
  });
  it("offers Start only to someone who may record", async () => {
    vi.mocked(fetchToday).mockResolvedValue(today({ can_record: false }) as never);
    render(<HomeView canRecordUi isReviewer navigate={vi.fn()} />);
    await screen.findByText("No chats yet today");
    expect(screen.queryByRole("button", { name: "Start conversation" })).toBeNull();
  });
});

describe("A chat at a glance", () => {
  it("never says that a customer who bought has left", async () => {
    const with_ = (outcome: ConversationCard["outcome"]) => { const one = card(); return { ...one, outcome, analysis: { ...one.analysis!, blocker: "High price" } }; };
    for (const [outcome, words] of [["converted", "What worried them"], ["lost", "Why they left"], ["follow_up", "What held them back"]] as const) {
      vi.mocked(fetchChatPage).mockResolvedValueOnce(chatPage([with_(outcome)])); render(<ChatsView isReviewer navigate={vi.fn()} search="" />); expect(await screen.findByText(words)).toBeTruthy(); cleanup();
    }
  });
});

describe("Customer chats", () => {
  it("sends the filters in the address to the server and pages by position", async () => {
    vi.mocked(fetchChatPage).mockResolvedValue(chatPage([card()], 45));
    render(<ChatsView isReviewer navigate={vi.fn()} search="?outcome=follow_up&min_score=65&max_score=79.99&evil=1" />);
    await waitFor(() => expect(fetchChatPage).toHaveBeenCalledWith({ outcome: "follow_up", min_score: 65, max_score: 79.99 }, 0));
    fireEvent.click(await screen.findByRole("button", { name: "Next page" }));
    await waitFor(() => expect(fetchChatPage).toHaveBeenLastCalledWith({ outcome: "follow_up", min_score: 65, max_score: 79.99 }, 20));
  });
  it("puts a chosen filter in the address and filters by outcome from the figures", async () => {
    const navigate = vi.fn(); render(<ChatsView isReviewer navigate={navigate} search="" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Converted/ }));
    expect(navigate).toHaveBeenLastCalledWith("/sales-recording/conversations?outcome=converted");
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "review:waiting" } });
    expect(navigate).toHaveBeenLastCalledWith("/sales-recording/conversations?review=waiting");
  });
  it("says when nothing matches and clears the filters", async () => {
    vi.mocked(fetchChatPage).mockResolvedValue(chatPage([]));
    const navigate = vi.fn(); render(<ChatsView isReviewer={false} navigate={navigate} search="?q=ring" />);
    await screen.findByText("No chats match"); fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(navigate).toHaveBeenCalledWith("/sales-recording/conversations");
    expect(screen.queryByLabelText("Associate")).toBeNull();
  });
});

describe("One chat", () => {
  const open = async (navigate = vi.fn(), tab: "review" | "transcript" = "review") => { render(<ChatDetail navigate={navigate} sessionId={ID} tab={tab} />); await screen.findByRole("heading", { name: "Bridal set" }); return navigate; };
  it("shows who, what and why, and plays from a quoted moment for managers", async () => {
    await open();
    for (const text of ["First visit", "Bridal necklace", "Above the budget", "Never asked the budget.", "Ask for a range early.", "Is it hallmarked?"]) expect(await screen.findByText(text)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /1:00 bridal necklace/ })[0]!);
    await waitFor(() => expect(fetchEvidenceAudio).toHaveBeenCalledWith(ID, 58500, expect.any(Number)));
  });
  it("keeps audio, review tools, deletion and download from the salesperson", async () => {
    as("staff"); vi.mocked(fetchConversationCard).mockResolvedValue(card({ is_reviewer: false, is_own: true })); vi.mocked(fetchAnalysisSnapshot).mockResolvedValue(snapshot({ is_reviewer: false, analyses: [{ ...analysis, review_state: "approve", reviews: null }] }));
    await open(); await screen.findByText("Never asked the budget.");
    for (const name of ["Play", "Approve", "Delete chat", "Download audio", "Correct transcript"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByLabelText("Outcome")).toBeTruthy();
  });
  it("offers deletion and download only with their own permissions", async () => {
    as("super_admin", "recording.review", "recording.delete", "recording.download_audio");
    const navigate = await open(); expect(await screen.findByRole("button", { name: "Download audio" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete chat" }));
    const dialog = within(screen.getByRole("dialog")); const confirm = dialog.getByRole("button", { name: "Delete chat" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText("Reason"), { target: { value: "Customer asked" } }); fireEvent.click(confirm);
    await waitFor(() => expect(deleteConversation).toHaveBeenCalledWith(ID, "Customer asked"));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/sales-recording/conversations"));
  });
  it("marks the AI's outcome as a suggestion and saves the one a person sets", async () => {
    await open(); expect(screen.getByText("AI suggestion")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "converted" } });
    await waitFor(() => expect(setChatOutcome).toHaveBeenCalledWith(ID, "converted"));
  });
  it("steps through the coaching notes, weakest first, and takes back a mark that was not saved", async () => {
    await open(); await screen.findByText("Never asked the budget."); expect(screen.getByText("Missed")).toBeTruthy();
    vi.mocked(rateCoachingNote).mockRejectedValueOnce(new WorkspaceError("No.", "denied"));
    fireEvent.click(screen.getByRole("button", { name: "Useful" })); expect(rateCoachingNote).toHaveBeenCalledWith("a1", "budget_asked", true);
    await screen.findByText("No."); expect(screen.getByRole("button", { name: "Useful" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Next note" })); expect(screen.getByText("No goodbye.")).toBeTruthy();
  });
  it("approves, needs a reason to flag, and asks for a new score", async () => {
    await open(); fireEvent.click(await screen.findByRole("button", { name: "Approve" })); await waitFor(() => expect(reviewAnalysis).toHaveBeenCalledWith("a1", "approve", null));
    fireEvent.click(screen.getByRole("button", { name: "More" })); await waitFor(() => expect((screen.getByRole("button", { name: "Flag" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Flag" })); await screen.findByText("Write a short reason first."); expect(reviewAnalysis).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Note or reason"), { target: { value: "Check the price talk" } }); await waitFor(() => expect((screen.getByRole("button", { name: "Score again" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Score again" })); await waitFor(() => expect(requestRescore).toHaveBeenCalledWith(ID, "Check the price talk"));
  });
  it("expands and collapses every scored area at once", async () => {
    await open(); fireEvent.click(await screen.findByRole("button", { name: "Expand all" }));
    expect(screen.getByRole("button", { name: /Greeting & SOP/ }).getAttribute("aria-expanded")).toBe("true"); expect(screen.getByText("Asked the budget")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Collapse all" })); expect(screen.getByRole("button", { name: /Greeting & SOP/ }).getAttribute("aria-expanded")).toBe("false");
  });
  it("searches the transcript and saves only the lines that changed", async () => {
    await open(vi.fn(), "transcript"); fireEvent.change(await screen.findByLabelText("Search transcript"), { target: { value: "bridal" } }); expect(screen.getByText("1 of 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Correct transcript" })); fireEvent.change(screen.getAllByLabelText("Words spoken")[1]!, { target: { value: "mujhe bridal set chahiye" } });
    fireEvent.click(screen.getByRole("button", { name: "Save correction" })); await screen.findByText("Write a short reason first."); expect(correctTranscript).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Misheard" } }); fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(correctTranscript).toHaveBeenCalledWith(ID, "r1", [{ segment_id: "s2", raw_text: "mujhe bridal set chahiye" }], "Misheard"));
  });
  const two = (roles: readonly ("employee" | "customer" | "unknown")[]) => snapshot({ segments: [
    { ...seg("s1", 0, roles[0]!, "Welcome to MK Jewels"), language: "en-IN", voice: "1" }, { ...seg("s2", 60, roles[1]!, "मुझे bridal necklace चाहिए"), language: "hi-IN", display_text: "mujhe bridal necklace chahiye", translation_en: "I want a bridal necklace", voice: "2" },
    { ...seg("s3", 70, roles[2]!, "مهرباني"), language: "sd-IN", display_text: "meharbani", translation_en: "Thank you", voice: "2" }] });
  it("reads every language in English, names it, and shows the original on request", async () => {
    vi.mocked(fetchAnalysisSnapshot).mockResolvedValue(two(["employee", "customer", "customer"])); await open(vi.fn(), "transcript");
    const recording = within(screen.getByRole("complementary", { name: "Recording" }));
    expect(await recording.findByText("I want a bridal necklace")).toBeTruthy(); expect(recording.getByText("Hindi")).toBeTruthy(); expect(recording.getByText("Sindhi")).toBeTruthy(); expect(recording.queryByText("English", { selector: "span" })).toBeNull();
    expect(recording.queryByText(/चाहिए/)).toBeNull();
    fireEvent.click(recording.getByRole("button", { name: "Original" })); expect(recording.getByText(/मुझे bridal necklace चाहिए/)).toBeTruthy(); expect(recording.getByText("mujhe bridal necklace chahiye")).toBeTruthy(); expect(recording.queryByText("I want a bridal necklace")).toBeNull();
  });
  it("offers no language switch for an English chat", async () => {
    await open(vi.fn(), "transcript"); await screen.findByLabelText("Search transcript"); expect(screen.queryByRole("button", { name: "Original" })).toBeNull(); expect(screen.queryByText(/salesperson\?/)).toBeNull();
  });
  it("asks once who the salesperson is when nobody could be named, and names every line", async () => {
    vi.mocked(fetchAnalysisSnapshot).mockResolvedValue(two(["unknown", "unknown", "unknown"])); await open(vi.fn(), "transcript");
    const ask = within(await screen.findByRole("group", { name: "Who is the salesperson?" }));
    expect(ask.getByRole("button", { name: /Voice 2.*I want a bridal necklace/ })).toBeTruthy(); expect(screen.getAllByText("Voice 2").length).toBe(3);
    fireEvent.click(ask.getByRole("button", { name: /Voice 1/ }));
    await waitFor(() => expect(nameVoices).toHaveBeenCalledWith(ID, "r1", { 1: "employee", 2: "customer" })); expect(await screen.findByText("Names saved. The review is being written again.")).toBeTruthy();
  });
  it("lets a manager turn wrong names round, and nobody else", async () => {
    vi.mocked(fetchAnalysisSnapshot).mockResolvedValue(two(["customer", "employee", "employee"])); const view = render(<ChatDetail navigate={vi.fn()} sessionId={ID} tab="transcript" />);
    fireEvent.click(await screen.findByRole("button", { name: "Wrong names?" })); fireEvent.click(screen.getByRole("button", { name: /Voice 1/ }));
    await waitFor(() => expect(nameVoices).toHaveBeenCalledWith(ID, "r1", { 1: "employee", 2: "customer" })); view.unmount();
    vi.mocked(fetchAnalysisSnapshot).mockResolvedValue({ ...two(["unknown", "unknown", "unknown"]), is_reviewer: false }); await open(vi.fn(), "transcript");
    await screen.findByLabelText("Search transcript"); expect(screen.queryByRole("group", { name: "Who is the salesperson?" })).toBeNull();
  });
  it("shows what a chat cost only to those who see the figures of the business", async () => {
    vi.mocked(fetchAiCosts).mockResolvedValue({ total_inr: 0.69, parts: [{ stage: "speech", model: "saaras:v4", seconds: 51.1, cost_inr: 0.5025 }, { stage: "read", model: "openai.gpt-oss-120b-1:0", seconds: 0, cost_inr: 0.03 }, { stage: "review", model: "openai.gpt-oss-120b-1:0", seconds: 0, cost_inr: 0.16 }] });
    await open(vi.fn(), "transcript"); fireEvent.click(await screen.findByRole("button", { name: "Overview" })); expect(screen.queryByText("Cost of this chat")).toBeNull(); expect(fetchAiCosts).not.toHaveBeenCalled(); cleanup();
    as("admin", "recording.review", "recording.analytics_all_branches"); await open(vi.fn(), "transcript"); fireEvent.click(await screen.findByRole("button", { name: "Overview" }));
    expect(await screen.findByText("Cost of this chat")).toBeTruthy(); expect(fetchAiCosts).toHaveBeenCalledWith(ID); expect(screen.getByText("₹0.50")).toBeTruthy(); expect(screen.getByText("₹0.69")).toBeTruthy(); expect(screen.getAllByText("gpt-oss-120b").length).toBe(2); expect(screen.getByText("51 sec, saaras:v4")).toBeTruthy();
  });
  it("adds up the month in the settings", async () => {
    vi.mocked(fetchWorkspaceSettings).mockResolvedValue({ can_configure: false, choices: null, models: [], ticket: { inr: null, can_change: false }, devices: { registered: 1 }, config: { enabled: true, retention_days: 7, coaching_enabled: false, consent_version: "pilot-v1", branches: [], employees: [] },
      health: { transcription_waiting: 0, analysis_waiting: 0, transcription_failed_7d: 0, analysis_failed_7d: 0, last_transcript_at: null, last_analysis_at: null } } as never);
    vi.mocked(fetchAiCosts).mockResolvedValue({ total_inr: 12.4, chats: 9 }); as("admin", "recording.review", "recording.analytics_all_branches");
    render(<SettingsView navigate={vi.fn()} />); expect(await screen.findByText("₹12.40")).toBeTruthy(); expect(screen.getByText("AI cost this month, 9 chats")).toBeTruthy();
  });
  it("says why there is no review, and that an old chat was removed", async () => {
    vi.mocked(fetchConversationCard).mockResolvedValue(card({ analysis: null, retention_expired: true })); vi.mocked(fetchAnalysisSnapshot).mockResolvedValue(snapshot({ analyses: [], segments: [], revisions: [], revision_id: null }));
    render(<ChatDetail navigate={vi.fn()} sessionId={ID} tab="review" />);
    expect(await screen.findByText(/removed after the retention period/)).toBeTruthy(); expect(screen.queryByLabelText("Outcome")).toBeNull(); expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
  });
});

describe("Action items", () => {
  it("counts each state, marks one done, and asks before it becomes a task", async () => {
    render(<ActionsView isReviewer navigate={vi.fn()} />); await screen.findByText("Call back with designs"); expect(screen.getByRole("button", { name: /Assigned.*2/ })).toBeTruthy(); expect(screen.getByText("1 overdue")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done: Call back with designs" })); await waitFor(() => expect(markActionDone).toHaveBeenCalledWith("a1", 0, true));
    fireEvent.click(screen.getByRole("button", { name: "Assign: Call back with designs" })); expect(createFollowUp).not.toHaveBeenCalled();
    const dialog = within(screen.getByRole("dialog")); fireEvent.change(dialog.getByLabelText("Due day"), { target: { value: "2099-01-02" } }); fireEvent.change(dialog.getByLabelText("By"), { target: { value: "first_half" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(createFollowUp).toHaveBeenCalledWith(expect.objectContaining({ analysisId: "a1", actionIndex: 0, channel: "whatsapp", dueDate: "2099-01-02", dueHalf: "first_half", ownerId: null })));
    expect(await screen.findByText("Task created.")).toBeTruthy();
  });
  it("links to the task once there is one instead of offering another", async () => {
    vi.mocked(fetchActionItems).mockResolvedValue(actionPage([action({ state: "assigned", task_id: "t9", owner_name: "Meera" })]));
    const navigate = vi.fn(); render(<ActionsView isReviewer navigate={navigate} />); fireEvent.click(await screen.findByRole("button", { name: "Open task" }));
    expect(navigate).toHaveBeenCalledWith("/tasks?task_id=t9"); expect(screen.queryByRole("button", { name: /^Assign:/ })).toBeNull();
  });
});

describe("Device tracking", () => {
  it("shows contact, recording and battery, and leaves an unknown battery out", async () => {
    const row = { device_id: "d1", name: null, code: "AB12CD", employee_name: "Asha", branch_name: "Store", can_manage: false, online: true, recording: "recording", online_ms: 3_600_000, recorded_ms: 1_800_000, sessions: 2, battery_percent: 18, battery_charging: false, battery_at: null, last_seen_at: "2026-11-05T06:00:00Z", open_session_id: null } as const;
    vi.mocked(fetchDeviceOverview).mockResolvedValue({ total: 2, summary: { devices: 2, active: 0, moderate: 1, none: 1, average_recorded_ms: 900_000, online: 1, interrupted: 0, top: "Asha" }, rows: [row, { ...row, device_id: "d2", employee_name: "Rohan", battery_percent: null, recording: "idle", online: false }] });
    render(<DevicesView navigate={vi.fn()} />); expect((await screen.findAllByText("Device AB12CD · Store")).length).toBe(2);
    expect(screen.getByText("18%")).toBeTruthy(); expect(screen.getAllByText(/^Battery/).length).toBe(1); expect(screen.queryByRole("button", { name: /Name .* device/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Contact"), { target: { value: "offline" } }); await waitFor(() => expect(fetchDeviceOverview).toHaveBeenLastCalledWith(expect.objectContaining({ from: expect.any(String) }), "offline", 0, 20));
  });
  it("explains to a manager what the recorder of a phone did, newest first", async () => {
    vi.mocked(fetchDeviceOverview).mockResolvedValue({ total: 1, summary: { devices: 1, active: 0, moderate: 0, none: 1, average_recorded_ms: 0, online: 1, interrupted: 0, top: null }, rows: [{ device_id: "d1", name: null, code: "AB12CD", employee_name: "Asha", branch_name: "Store", can_manage: true, online: true, recording: "idle", online_ms: 0, recorded_ms: 0, sessions: 0, battery_percent: null, battery_charging: false, battery_at: null, last_seen_at: "2026-11-05T06:00:00Z", open_session_id: null }] });
    render(<DevicesView navigate={vi.fn()} />); fireEvent.click(await screen.findByRole("button", { name: "What Asha's recorder did" }));
    const log = within(await screen.findByRole("dialog", { name: "Asha's recorder" })); const lines = await log.findAllByRole("listitem");
    expect(lines.map((li) => li.lastChild?.textContent)).toEqual(["Audio busy", "Continue"]);
  });
});
