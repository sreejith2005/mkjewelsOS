import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchTaskControlSnapshot } from "./api";
import { defaultFilters } from "./filters";

const { fetchProgress, fetchEvidence } = vi.hoisted(() => ({
  fetchProgress: vi.fn(),
  fetchEvidence: vi.fn(),
}));
vi.mock("@/features/analytics/api", () => ({
  fetchEmployeeTaskProgress: fetchProgress,
  fetchReportingOptions: vi.fn(),
}));
vi.mock("@/features/taskEvidence/api", () => ({ fetchTaskEvidenceWorkspace: fetchEvidence }));

const filters = defaultFilters("2026-12-03");
const progress = { employees: [], departments: [], branches: [] };
const evidence = { stats: {} };

beforeEach(() => {
  fetchProgress.mockReset();
  fetchEvidence.mockReset();
});

describe("Task Control snapshot reads", () => {
  it("loads Tasks even if an employee progress request would be slow", async () => {
    fetchProgress.mockReturnValue(new Promise(() => {}));
    fetchEvidence.mockResolvedValue(evidence);

    await expect(fetchTaskControlSnapshot("tasks", filters, "all", 2, 50)).resolves.toEqual({
      tab: "tasks", evidence,
    });
    expect(fetchProgress).not.toHaveBeenCalled();
    expect(fetchEvidence).toHaveBeenCalledWith(expect.objectContaining({ page: 2, page_size: 50 }));
  });

  it("loads People even if a task list request would be slow", async () => {
    fetchEvidence.mockReturnValue(new Promise(() => {}));
    fetchProgress.mockResolvedValue(progress);

    await expect(fetchTaskControlSnapshot("people", filters, "all", 1, 25)).resolves.toEqual({
      tab: "people", progress,
    });
    expect(fetchEvidence).not.toHaveBeenCalled();
  });

  it("requests uncovered occurrences only for the selected employee's Tasks list", async () => {
    const person = { ...filters, user_profile_id: "employee" };
    fetchProgress.mockResolvedValue(progress);
    fetchEvidence.mockResolvedValue(evidence);

    await fetchTaskControlSnapshot("tasks", person, "all", 1, 25);
    expect(fetchEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ user_profile_id: "employee", include_coverage: 1 }));
    await fetchTaskControlSnapshot("overview", person, "all", 1, 25);
    expect(fetchEvidence.mock.lastCall?.[0]).not.toHaveProperty("include_coverage");
  });

  it("starts both Overview reads together", async () => {
    let resolveProgress!: (value: typeof progress) => void;
    fetchProgress.mockReturnValue(new Promise<typeof progress>((resolve) => { resolveProgress = resolve; }));
    fetchEvidence.mockResolvedValue(evidence);

    const pending = fetchTaskControlSnapshot("overview", filters, "all", 1, 25);
    expect(fetchProgress).toHaveBeenCalledOnce();
    expect(fetchEvidence).toHaveBeenCalledOnce();
    resolveProgress(progress);
    await expect(pending).resolves.toEqual({ tab: "overview", progress, evidence });
  });
});
