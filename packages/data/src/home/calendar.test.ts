import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc: (name: string, args: unknown) => ({ abortSignal: () => mocks.rpc(name, args), then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => mocks.rpc(name, args).then(resolve, reject) }) }) }));
import { loadHomeCalendar } from "./calendar";
import { resetMissingRpcsForTests } from "./missingRpc";

const missing = { data: null, error: { code: "PGRST202", message: "Could not find the function", status: 404 } };
beforeEach(() => { mocks.rpc.mockReset(); resetMissingRpcsForTests(); });

it("reads own and delegated tasks for the range", async () => {
  mocks.rpc.mockResolvedValue({ data: { timezone: "Asia/Kolkata", tasks: [
    { task_id: "t1", title: "DEMO", due: "2026-12-11T12:30:00+00:00", status: "pending", priority: "high", overdue: false, delegated: true, assignees: "SREEJITH MADHAVADAS" },
    { task_id: "t2", title: "Mine", due: "2026-12-12T05:30:00+00:00", status: "in_progress", priority: null, overdue: false, delegated: false, assignees: "SANKET KADAM" },
    { title: "broken row" },
  ] }, error: null });
  const tasks = await loadHomeCalendar("2026-12-07", "2026-12-14");
  expect(mocks.rpc).toHaveBeenCalledWith("get_home_calendar", { p_from: "2026-12-07", p_to: "2026-12-14" });
  expect(tasks).toEqual([
    { id: "t1", title: "DEMO", due: "2026-12-11T12:30:00+00:00", status: "pending", priority: "high", overdue: false, delegated: true, assignees: "SREEJITH MADHAVADAS" },
    { id: "t2", title: "Mine", due: "2026-12-12T05:30:00+00:00", status: "in_progress", priority: null, overdue: false, delegated: false, assignees: "SANKET KADAM" },
  ]);
});

it("answers null before 0527 is applied and stops asking", async () => {
  mocks.rpc.mockResolvedValue(missing);
  expect(await loadHomeCalendar("2026-12-07", "2026-12-14")).toBeNull();
  expect(await loadHomeCalendar("2026-12-07", "2026-12-14")).toBeNull();
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it("passes a real error through", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Home is switched off" } });
  await expect(loadHomeCalendar("2026-12-07", "2026-12-14")).rejects.toMatchObject({ code: "42501" });
});
