// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseSiAnalytics, type SiAnalytics } from "@jewelos/core/salesScore/analytics";
import { fetchSiAnalytics, fetchSiOptions, fetchSiSessions } from "@jewelos/data/recordingAnalytics";
import { AnalyticsView } from "./AnalyticsView";
import { INSIGHT_VIEWS } from "./routes";
import { createLatestGate, useRevisionQuery } from "./useRevisionQuery";

vi.mock("@jewelos/data", () => {
  class WorkspaceError extends Error { kind = "unavailable"; }
  return { WorkspaceError, fetchChatPage: vi.fn(async () => ({ rows: [], is_reviewer: true, summary: {}, top: null })) };
});
vi.mock("@/auth/AuthContext", () => ({ useAuth: () => ({ profile: null, access: null }) }));
vi.mock("@jewelos/data/recordingAnalytics", () => {
  class SupersededError extends Error {}
  return { SupersededError, fetchSiAnalytics: vi.fn(), fetchSiOptions: vi.fn(), fetchSiSessions: vi.fn() };
});

const B1 = "11111111-1111-4111-8111-111111111111"; const B2 = "22222222-2222-4222-8222-222222222222"; const E1 = "33333333-3333-4333-8333-333333333333";
const store = (id: string, name: string, converted: number) => ({ branch_id: id, branch_name: name, employees: 2, sessions: 10, scored: 8, average_score: 70, known: 10, converted });
function summary(over: Record<string, unknown> = {}): SiAnalytics {
  return parseSiAnalytics({
    meta: { from: "2026-10-01", to: "2026-10-05", min_sample: 5, ticket_inr: 50_000, branches: [{ id: B1, name: "Main" }, { id: B2, name: "Second" }], freshness: { analysis_enabled: true, analysis_waiting: 1 } },
    current: { sessions: 20, scored: 16, average_score: 71, average_duration_ms: 240000, outcome: { known: 20, converted: 8, follow_up: 7, lost: 5 }, funnel: { engaged: 20, interest: 18, price: 9, converted: 8 } },
    prior: { sessions: 10, outcome: { known: 2, converted: 2 } }, by_branch: [store(B1, "Main", 6), store(B2, "Second", 2)],
    by_employee: [{ employee_id: E1, employee_name: "Asha", branch_id: B1, sessions: 9, scored: 6, average_score: 80, known: 6, converted: 3 }, { employee_id: "e2", employee_name: "Ravi", branch_id: B1, sessions: 3, scored: 2, average_score: 95, known: 2, converted: 2 }],
    ...over,
  });
}
const navigate = vi.fn(); const RANGE = "period=custom&from=2026-10-01&to=2026-10-05";
const show = (view: (typeof INSIGHT_VIEWS)[number], search = RANGE) => <AnalyticsView navigate={navigate} search={search} view={view} views={INSIGHT_VIEWS} />;
beforeEach(() => {
  vi.mocked(fetchSiAnalytics).mockResolvedValue(summary());
  vi.mocked(fetchSiOptions).mockResolvedValue({ branches: [{ id: B1, name: "Main" }, { id: B2, name: "Second" }], employees: [{ id: E1, name: "Asha", branch_id: B1 }] });
  vi.mocked(fetchSiSessions).mockResolvedValue({ rows: [], has_more: false, total: 8 });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("latest request wins", () => {
  it("a newer request aborts and outranks the older one", () => {
    const gate = createLatestGate();
    const first = gate.begin(); const second = gate.begin();
    expect(first.signal.aborted).toBe(true);
    expect(first.isCurrent()).toBe(false);
    expect(second.isCurrent()).toBe(true);
    gate.cancel();
    expect(second.isCurrent()).toBe(false);
  });
  it("a slow old response never overwrites the current filters' result", async () => {
    const pending = new Map<string, (value: string) => void>();
    function Probe({ k }: { k: string }) {
      const state = useRevisionQuery(k, () => new Promise<string>((resolve) => pending.set(k, resolve)));
      return <p>{state.data ?? "none"}</p>;
    }
    const { rerender } = render(<Probe k="old" />);
    rerender(<Probe k="new" />);
    await act(async () => { pending.get("new")!("new result"); });
    await act(async () => { pending.get("old")!("old result"); });
    expect(screen.getByText("new result")).toBeTruthy();
    expect(screen.queryByText("old result")).toBeNull();
  });
});

describe("Analytics", () => {
  it("reads once per filter change, not per page", async () => {
    const { rerender } = render(show("sales")); await screen.findByText("Where customers drop off");
    rerender(show("leadership")); await screen.findByText("Estimated sales a week");
    expect(fetchSiAnalytics).toHaveBeenCalledTimes(1); expect(vi.mocked(fetchSiAnalytics).mock.calls[0]![0]).toEqual({ from: "2026-10-01", to: "2026-10-05" });
    rerender(show("leadership", `${RANGE}&branch=${B1}`)); await waitFor(() => expect(fetchSiAnalytics).toHaveBeenCalledTimes(2));
    expect(vi.mocked(fetchSiAnalytics).mock.calls[1]![0]).toEqual({ from: "2026-10-01", to: "2026-10-05", branch_ids: [B1] });
  });
  it("shows the rate, the change only against a comparable period, the biggest leak, and what is still being processed", async () => {
    render(show("sales")); expect(await screen.findByRole("button", { name: "40%" })).toBeTruthy(); expect(screen.getByText("+100%")).toBeTruthy(); // Two finished chats before are too few to compare a rate with.
    expect(screen.getByText("9 chats")).toBeTruthy(); expect(screen.getByText("1 still being processed.")).toBeTruthy();
    const second = within(screen.getByRole("table", { name: "Stores" })).getByRole("row", { name: /Second/ }); expect(second.textContent).toContain("40pts · ₹2L"); expect(second.textContent).toContain("Act now");
  });
  it("shows no money until an average sale is set", async () => {
    vi.mocked(fetchSiAnalytics).mockResolvedValue(summary({ meta: { from: "2026-10-01", to: "2026-10-05", freshness: { analysis_enabled: true } } }));
    render(show("leadership")); await screen.findByText("Converted chats a week"); expect(document.body.textContent).not.toContain("₹");
  });
  it("opens the chats behind a figure and narrows to a store by its row", async () => {
    render(show("sales")); fireEvent.click(await screen.findByRole("button", { name: "40%" }));
    const dialog = await screen.findByRole("dialog", { name: "Conversion" }); await within(dialog).findByText("8 chats");
    expect(fetchSiSessions).toHaveBeenCalledWith({ from: "2026-10-01", to: "2026-10-05" }, "outcome:converted", undefined, expect.any(AbortSignal));
    fireEvent.keyDown(document, { key: "Escape" }); fireEvent.click(screen.getByRole("button", { name: "Second" }));
    expect(navigate).toHaveBeenLastCalledWith(expect.stringContaining(`branch=${B2}`));
  });
  it("puts period, store and page changes in the address", async () => {
    render(show("sales", "")); fireEvent.change(screen.getByLabelText("Period"), { target: { value: "week" } }); expect(navigate).toHaveBeenLastCalledWith("/sales-recording/insights?view=sales&period=week");
    fireEvent.change(await screen.findByLabelText("Store"), { target: { value: B1 } }); expect(navigate).toHaveBeenLastCalledWith(`/sales-recording/insights?view=sales&branch=${B1}`);
    fireEvent.click(screen.getByRole("button", { name: "Rankings" })); expect(navigate).toHaveBeenLastCalledWith("/sales-recording/insights?view=rankings");
  });
  it("ranks only those with enough chats", async () => {
    render(show("rankings")); const table = within(await screen.findByRole("table", { name: "Ranking" }));
    expect(table.getByRole("rowheader", { name: /Asha/ })).toBeTruthy(); expect(table.queryByText("Ravi")).toBeNull(); expect(screen.getByText("1 not ranked yet: too few chats.")).toBeTruthy();
  });
  it("hides the Coaching page where its part is switched off", () => {
    render(<AnalyticsView navigate={navigate} search="" view="sales" views={INSIGHT_VIEWS.filter((view) => view !== "coaching")} />);
    expect(screen.queryByRole("button", { name: "Coaching" })).toBeNull();
  });
});
