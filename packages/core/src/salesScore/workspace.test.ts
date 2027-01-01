import { describe, expect, it } from "vitest";
import {
  chatFiltersFromQuery, chatFiltersToQuery, chatTitle, conversationStatus, formatDuration, formatRecordedTotal, groupByIstDay, istDateKey, parseActionPage, parseChatPage,
  parseConversationCard, parseDevicePage, parseToday, parseWorkspaceSettings, relativeTime, scoreBand, type ConversationCard,
} from "./workspace";

const card = (patch: Partial<ConversationCard> = {}): ConversationCard => ({
  id: "s1", employee_id: "e1", employee_name: "Asha", branch_name: "Store", created_at: "2026-11-05T06:00:00Z", capture_ended_at: null, status: "ready",
  stage: "ready", error_reason: null, expires_at: "2026-11-12T06:00:00Z", retention_expired: false, duration_ms: 240_000,
  transcript_ready: true, awaiting_review: false, outcome: null, outcome_source: null, outcome_by: null, analysis: null, ...patch,
});
const analysis = { id: "a", status: "scored", review_state: "approve", score: 82.5, title: "Bridal set for March", products: ["ring", 4], action_count: 2, status_reasons: [] };

describe("chat filters in the URL", () => {
  it("round-trips every supported filter", () => {
    const filters = { q: "chain", branch_id: "11111111-1111-4111-8111-111111111111", date_from: "2026-11-01", date_to: "2026-11-05", stage: "ready", outcome: "converted", review: "waiting", min_score: 60, max_minutes: 30 } as const;
    expect(chatFiltersFromQuery(chatFiltersToQuery(filters))).toEqual(filters);
  });
  it("drops malformed and unknown values instead of sending them", () => {
    expect(chatFiltersFromQuery("?stage=deleted&outcome=sold&min_score=500&from=yesterday&employee=bob&review=x&evil=1")).toEqual({});
  });
  it("produces an empty query for no filters", () => {
    expect(chatFiltersToQuery({})).toBe("");
  });
});

describe("India-time grouping", () => {
  it("puts a late-evening UTC time on the next IST day", () => {
    expect(istDateKey("2026-11-04T19:00:00Z")).toBe("2026-11-05");
  });
  it("labels today and yesterday and keeps order", () => {
    const now = new Date("2026-11-05T10:00:00Z");
    const groups = groupByIstDay([card({ id: "a", created_at: "2026-11-05T05:00:00Z" }), card({ id: "b", created_at: "2026-11-04T05:00:00Z" }), card({ id: "c", created_at: "2026-11-01T05:00:00Z" })], now);
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday", "Sun, 1 Nov"]);
  });
});

describe("plain wording", () => {
  it("formats durations people read at a glance", () => {
    expect([45_000, 240_000, 3_900_000].map(formatDuration)).toEqual(["45 sec", "4 min", "1 h 05 min"]);
    expect(formatRecordedTotal(12_600_000)).toBe("3.5 h");
  });
  it("never says Saved while audio is still uploading", () => {
    expect(conversationStatus(card({ stage: "saving", status: "saving" })).label).toBe("Saving");
    expect(conversationStatus(card({ stage: "saving", status: "saving" })).detail).toBe("The recording is still being sent: 4 min has arrived so far.");
  });
  it("explains an interrupted recording without blame", () => {
    const open = conversationStatus(card({ stage: "needs_attention", error_reason: "capture_interrupted", capture_ended_at: null, duration_ms: 120_000 }));
    expect(open.label).toBe("Not finished");
    expect(open.detail).toBe("This recording is not finished: 2 min has arrived so far. Open JewelOS on the device that recorded it. It sends the rest by itself; then press Finish and save there.");
    expect(conversationStatus(card({ stage: "needs_attention", error_reason: "capture_interrupted", capture_ended_at: null, duration_ms: 0 })).detail).toMatch(/nothing has arrived so far/);
    expect(conversationStatus(card({ stage: "needs_attention", error_reason: "processing_retries_exhausted" })).label).toBe("Needs attention");
  });
  it("shows removed conversations as removed and a pending review as pending", () => {
    expect(conversationStatus(card({ retention_expired: true })).label).toBe("Removed");
    expect(conversationStatus(card({ awaiting_review: true })).detail).toMatch(/manager is reviewing/);
  });
  it("bands scores on one scale", () => {
    expect([80, 65, 50, 49.9].map(scoreBand)).toEqual(["excellent", "good", "average", "below"]);
  });
  it("describes time since last contact", () => {
    const now = new Date("2026-11-05T10:00:00Z");
    expect(["2026-11-05T09:59:40Z", "2026-11-05T09:56:00Z", "2026-11-05T07:00:00Z"].map((value) => relativeTime(value, now))).toEqual(["just now", "4 min ago", "3 h ago"]);
  });
});

describe("contract parsers", () => {
  it("reads a page with its summary and rejects a bad stage", () => {
    const row = { ...card(), outcome: "converted", outcome_source: "staff", outcome_by: "Meera", analysis };
    const page = parseChatPage({ rows: [row], is_reviewer: true, summary: { total: 9, average_score: 71.2, converted: 4 }, top: { name: "Asha", average: 88 } });
    expect(page.rows[0]).toMatchObject({ outcome: "converted", outcome_source: "staff", analysis: { score: 82.5, products: ["ring"] } });
    expect(page.summary).toEqual({ total: 9, average_score: 71.2, converted: 4, follow_up: 0, lost: 0, not_scored: 0 });
    expect(page.top).toEqual({ name: "Asha", average: 88 });
    expect(() => parseChatPage({ rows: [{ ...row, stage: "deleted" }], summary: {} })).toThrow();
  });
  it("names a chat by its title, else by its time, and never leaks an unapproved title", () => {
    expect(chatTitle(parseConversationCard({ ...card(), analysis }))).toBe("Bridal set for March");
    expect(chatTitle(card())).toBe("Chat at 11:30 am");
    expect(chatTitle(card({ awaiting_review: true }))).toBe("Waiting for review");
  });
  it("keeps only yes/no answers in the notes a person marked", () => {
    expect(parseConversationCard({ ...card(), my_notes: { listening: true, budget_asked: "no" } }).my_notes).toEqual({ listening: true });
  });
  it("drops malformed next actions rather than rendering them", () => {
    const today = parseToday({ can_record: true, today: { total: 2 }, recent: [], coaching: { reviewed: 0 }, next_actions: [{ session_id: "s" }, { session_id: "s", analysis_id: "a", action_index: 0, action: "Call", created_at: "2026-11-05T06:00:00Z" }] });
    expect(today.next_actions).toHaveLength(1);
    expect(today.today.total).toBe(2);
  });
  it("reads action items and refuses an unknown state", () => {
    const row = { session_id: "s", analysis_id: "a", action_index: 0, action: "Call", created_at: "2026-11-05T06:00:00Z", state: "assigned", timing: "someday" };
    expect(parseActionPage({ rows: [row], counts: { open: 3 } })).toMatchObject({ counts: { open: 3, assigned: 0, done: 0, overdue: 0 }, rows: [{ state: "assigned", timing: null, marked: false }] });
    expect(() => parseActionPage({ rows: [{ ...row, state: "gone" }], counts: {} })).toThrow();
  });
  it("reads devices and leaves an unknown battery unknown", () => {
    const row = { device_id: "d", recording: "idle", last_seen_at: "2026-11-05T06:00:00Z", employee_name: "Asha" };
    const page = parseDevicePage({ rows: [row], total: 1, summary: { devices: 1 } });
    expect(page.summary).toMatchObject({ devices: 1, active: 0, top: null });
    expect(page.rows[0]).toMatchObject({ battery_percent: null, online: false, recorded_ms: 0 });
    expect(() => parseDevicePage({ rows: [{ ...row, recording: "listening" }], total: 1, summary: {} })).toThrow();
  });
  it("reads the average sale value from the stored settings", () => {
    expect(parseWorkspaceSettings({ can_configure: true, config: {}, crm_outcomes: { estimated_ticket_inr: 85000, can_change: true } }).ticket).toEqual({ inr: 85000, can_change: true });
    expect(parseWorkspaceSettings({ can_configure: false, config: {} }).ticket).toEqual({ inr: null, can_change: false });
  });
});
