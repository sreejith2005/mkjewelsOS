// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ page: vi.fn(), tabs: vi.fn(), supervised: vi.fn(), viewAll: false }));
vi.mock("@/auth/AuthContext", async () => {
  const { builtinAccessContext } = await vi.importActual<typeof import("@jewelos/core")>("@jewelos/core");
  const profile = { id: "coordinator", tenant_id: "tenant", user_role: "staff" as const };
  return { useAuth: () => {
    const access = builtinAccessContext(profile);
    return { profile, access: mocks.viewAll ? { ...access, permissions: { ...access.permissions, "supervision.view_all": true } } : access };
  } };
});
vi.mock("@/features/tasks/api", () => ({
  loadTaskPage: mocks.page, loadTaskTabCounts: mocks.tabs, loadTaskFeed: vi.fn(), loadTaskSearchPage: vi.fn(),
  ensureMyRecurringTasks: async () => ({ created: 0 }), loadMyOnDemandDuties: async () => [], startOnDemandDuty: vi.fn(),
  loadTaskFeedReferenceData: async () => ({ categories: [] }), loadTaskAuthoringReferenceData: vi.fn(),
  createDelegationTask: vi.fn(), reviseTask: vi.fn(), updateTask: vi.fn(), uploadAndCompleteTask: vi.fn(),
  uploadTaskAttachment: vi.fn(), loadFmsTaskDeepLink: vi.fn(),
}));
vi.mock("@/features/realtime/useTenantRealtimeRefresh", () => ({ useTenantRealtimeRefresh: vi.fn() }));
vi.mock("@jewelos/data/tasks/supervisedWork", () => ({ fetchSupervisedWork: mocks.supervised }));
vi.mock("@/features/tasks/supervising/SupervisingPanel", () => ({ SupervisingPanel: () => <section aria-label="Supervised work list" /> }));
import { TasksPage } from "./TasksPage";

const probe = (coordinator: boolean) => ({ coordinatorId: "coordinator", canAll: false, isCoordinator: coordinator, total: 0, doers: [], rows: [],
  counts: { open: coordinator ? 3 : 0, overdue: 0, today: 0, upcoming: 0, no_date: 0, completed: 0, needs_follow_up: 0, escalated: 0 } });

// The clock is faked, so the views' shared chunk is loaded before it starts.
beforeAll(async () => { await import("@/features/tasks/taskViews"); });
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  window.history.replaceState({}, "", "/tasks");
  mocks.page.mockResolvedValue({ tasks: [], total: 0, counts: { pending: 0, overdue: 0, completed: 0, open: 0 } });
  mocks.tabs.mockResolvedValue({ mine: 0, delegated: 0, inLoop: 0, fms: 0 });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.useRealTimers(); mocks.viewAll = false; });
const later = () => act(async () => { await vi.advanceTimersByTimeAsync(1600); });

it("adds a Supervising tab for a coordinator, kept apart from My Tasks", async () => {
  mocks.supervised.mockResolvedValue(probe(true));
  render(<TasksPage />); await later();
  const tab = screen.getByRole("button", { name: /Supervising \(3\)/ });
  expect(screen.getByRole("button", { name: /^My Tasks/ }).getAttribute("aria-pressed")).toBe("true");
  const feedReads = mocks.page.mock.calls.length;
  fireEvent.click(tab); await later();
  expect(screen.getByRole("region", { name: "Supervised work list" })).toBeTruthy();
  expect(tab.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: /^My Tasks/ }).getAttribute("aria-pressed")).toBe("false");
  expect(window.location.search).toBe("?view=supervising");
  // The personal feed is not reloaded while Supervising is open.
  expect(mocks.page.mock.calls.length).toBe(feedReads);
  fireEvent.click(screen.getByRole("button", { name: /^My Tasks/ })); await later();
  expect(screen.queryByRole("region", { name: "Supervised work list" })).toBeNull();
  expect(window.location.search).toBe("");
});

it("does not offer the tab to someone who supervises nothing", async () => {
  mocks.supervised.mockResolvedValue(probe(false));
  render(<TasksPage />); await later();
  expect(screen.queryByRole("button", { name: /Supervising/ })).toBeNull();
});

it("opens Supervising directly from its link", async () => {
  mocks.supervised.mockResolvedValue(probe(true));
  window.history.replaceState({}, "", "/tasks?view=supervising");
  render(<TasksPage />); await later();
  expect(screen.getByRole("region", { name: "Supervised work list" })).toBeTruthy();
});
