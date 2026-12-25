// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PerformanceRecord, PerformanceSummary } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ summary: vi.fn(), records: vi.fn() }));
vi.mock("@jewelos/data/analytics/index", () => ({ fetchTaskPerformance: mocks.summary, fetchTaskPerformanceRecords: mocks.records }));

const { PersonReportSheet } = await import("./PersonReportSheet");

const summary: PerformanceSummary = {
  assigned: 10, on_time: 4, late: 2, completed_untimed: 0, pending: 1, in_progress: 1, overdue: 2,
  excluded: 0, excluded_rejected: 0, excluded_skipped: 0, excluded_stopped: 0, excluded_cancelled_run: 0, work_items: 10,
};
const record = (id: string, title: string, extra: Partial<PerformanceRecord> = {}): PerformanceRecord => ({
  work_id: id, person_id: "p1", employee_name: "Neha", work_kind: "task", title, task_id: id, instance_id: null, stage_id: null,
  reference_number: null, flow_name: null, stage_name: null, status: "pending", bucket: "pending", excluded_reason: null,
  due: "2026-12-08T06:30:00Z", done_at: null, overdue_minutes: null, delay_minutes: null, ...extra,
});

afterEach(() => { cleanup(); mocks.summary.mockReset(); mocks.records.mockReset(); });

describe("A person's full report", () => {
  it("shows their totals and the tasks behind each number, for someone else in the team scope", async () => {
    mocks.summary.mockResolvedValue({ summary });
    mocks.records.mockImplementation(({ selector }: { selector: string }) => Promise.resolve(selector === "overdue"
      ? { total: 1, offset: 0, limit: 50, rows: [record("t2", "Count the stock", { bucket: "overdue", overdue_minutes: 1500 })] }
      : { total: 1, offset: 0, limit: 50, rows: [record("t1", "Polish the display")] }));
    const navigate = vi.fn();
    const close = vi.fn();
    render(<PersonReportSheet onClose={close} onNavigate={navigate} person={{ id: "p1", name: "Neha Shah", subtitle: "Sales" }} selfId="me" />);
    const figures = await screen.findByLabelText("Neha Shah report");
    expect(within(figures).getByText("Total tasks").nextElementSibling?.textContent).toBe("10");
    expect(within(figures).getByText("Done").nextElementSibling?.textContent).toBe("6");
    expect(within(figures).getByText("Overdue").nextElementSibling?.textContent).toBe("2");
    expect(within(figures).getByText("Delayed").nextElementSibling?.textContent).toBe("2");
    const filter = mocks.summary.mock.calls[0]![0];
    expect(filter).toMatchObject({ scope: "team", user_profile_id: "p1", kind: "all" });
    expect(await screen.findByText("Polish the display")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Overdue/ }));
    fireEvent.click(await screen.findByText("Count the stock"));
    expect(close).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith("/tasks?task_id=t2&view=delegated");
  });

  it("starts on the period it was opened with, says which, and moves on only when asked", async () => {
    mocks.summary.mockResolvedValue({ summary, statisticsSince: null });
    mocks.records.mockResolvedValue({ total: 1, offset: 0, limit: 50, rows: [record("t1", "Polish the display")] });
    const actions = vi.fn(() => <button type="button">Show their tasks</button>);
    render(<PersonReportSheet actions={actions} cohort={{ label: "Last 30 days", from: "2026-11-25", to: "2026-12-24", branch_id: "b1", search: "ring" }} onClose={vi.fn()} onNavigate={vi.fn()} person={{ id: "p1", name: "Neha" }} selfId="me" />);
    await screen.findByLabelText("Neha report");
    expect(mocks.summary.mock.calls[0]![0]).toMatchObject({ scope: "team", from: "2026-11-25", to: "2026-12-24", branch_id: "b1", search: "ring", user_profile_id: "p1" });
    expect(mocks.records.mock.calls[0]![0].filter).toEqual(mocks.summary.mock.calls[0]![0]);
    expect(screen.getByRole("button", { name: "Last 30 days" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("25 Nov 2026 to 24 Dec 2026 · “ring”")).toBeTruthy();
    expect(actions).toHaveBeenLastCalledWith("cohort");
    fireEvent.click(screen.getByRole("button", { name: "Overall" }));
    await vi.waitFor(() => expect(mocks.summary.mock.calls.at(-1)![0]).toMatchObject({ range: "all_time" }));
    expect(mocks.summary.mock.calls.at(-1)![0].search).toBeUndefined();
    expect(actions).toHaveBeenLastCalledWith("overall");
  });

  it("pages through every task behind a figure and never repeats one", async () => {
    mocks.summary.mockResolvedValue({ summary: { ...summary, assigned: 101 } });
    const all = Array.from({ length: 101 }, (_, index) => record(`t${index}`, `Task ${index}`));
    mocks.records.mockImplementation(({ offset = 0, limit }: { offset?: number; limit: number }) => Promise.resolve({ total: 101, offset, limit, rows: all.slice(Math.max(0, offset - 1), offset + limit) }));
    render(<PersonReportSheet initialList="assigned" onClose={vi.fn()} onNavigate={vi.fn()} person={{ id: "p1", name: "Neha" }} selfId="me" />);
    expect(await screen.findByText("50 of 101")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("100 of 101")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    await vi.waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(101));
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("drops a page that arrives after the period changed, and offers another try after a failure", async () => {
    mocks.summary.mockResolvedValue({ summary });
    let late: (value: unknown) => void = () => undefined;
    mocks.records.mockImplementation(({ filter, offset }: { filter: { range?: string }; offset?: number }) => offset ? new Promise((resolve) => { late = resolve; })
      : Promise.resolve({ total: 60, offset: 0, limit: 50, rows: [record("a", filter.range === "today" ? "Today's task" : "Older task")] }));
    render(<PersonReportSheet onClose={vi.fn()} onNavigate={vi.fn()} person={{ id: "p1", name: "Neha" }} selfId="me" />);
    await screen.findByText("Older task");
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await screen.findByText("Today's task");
    late({ total: 60, offset: 1, limit: 50, rows: [record("b", "From the old period")] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("From the old period")).toBeNull();
    mocks.summary.mockRejectedValueOnce(new Error("timeout"));
    fireEvent.click(screen.getByRole("button", { name: "This week" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Neha report")).toBeTruthy();
  });

  it("uses the personal scope for the signed-in person and explains a refusal instead of showing zeros", async () => {
    mocks.summary.mockRejectedValue(new Error("Team performance is not authorized"));
    mocks.records.mockResolvedValue({ total: 0, offset: 0, limit: 50, rows: [] });
    render(<PersonReportSheet onClose={vi.fn()} onNavigate={vi.fn()} person={{ id: "me", name: "Me" }} selfId="me" />);
    expect((await screen.findByRole("alert")).textContent).toContain("do not have access");
    expect(mocks.summary.mock.calls[0]![0]).toMatchObject({ scope: "me" });
    expect(mocks.summary.mock.calls[0]![0].user_profile_id).toBeUndefined();
  });
});
