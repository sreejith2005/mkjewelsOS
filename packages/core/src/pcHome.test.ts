import { describe, expect, it } from "vitest";
import { followUpSlotAt, followUpSlotStates, followUpSlotsDue, parsePcHomeWork, parsePcWorkList, parsePcWorkSearch, pcDelayLabel, pcHomeRowPath, pcWorkPath, pcWorkPayload, type PcHomeRow } from "./pcHome";

const TZ = "Asia/Kolkata";

describe("follow-up slots (same cases as supabase/tests/0598_pc_home_follow_up_slots.test.sql)", () => {
  it.each([
    ["2026-01-05T15:00:00+05:30", "2026-01-05", ["morning", "afternoon"]],
    ["2026-01-05T11:00:00+05:30", "2026-01-05", ["morning"]],
    ["2026-01-05T08:00:00+05:30", "2026-01-05", ["morning"]],
    ["2026-01-05T13:00:00+05:30", "2026-01-05", ["morning"]],
    ["2026-01-05T18:30:00+05:30", "2026-01-05", ["morning", "afternoon", "evening"]],
    ["2026-01-05T15:00:00+05:30", "2026-01-06", ["morning", "afternoon", "evening"]],
    ["2026-01-05T15:00:00+05:30", "2026-01-04", []],
    [null, "2026-01-05", []],
  ] as const)("due %s on %s", (due, day, expected) => {
    expect(followUpSlotsDue(due, day, TZ)).toEqual(expected);
  });

  it.each([
    ["2026-01-05T08:00:00+05:30", "morning"],
    ["2026-01-05T12:59:00+05:30", "morning"],
    ["2026-01-05T13:00:00+05:30", "afternoon"],
    ["2026-01-05T17:00:00+05:30", "evening"],
    ["2026-01-05T22:30:00+05:30", "evening"],
  ] as const)("a follow-up at %s counts for the %s", (at, slot) => {
    expect(followUpSlotAt(new Date(at), TZ)).toBe(slot);
  });
});

describe("today's slot states", () => {
  const base = { supervised: true, supervised_since: "2026-01-01T10:00:00+05:30", done_at: null, followed_slots: [] as PcHomeRow["followed_slots"] };
  it("due at 3 pm, seen at 2 pm with a morning follow-up", () => {
    expect(followUpSlotStates({ ...base, due: "2026-01-05T15:00:00+05:30", followed_slots: ["morning"] }, "2026-01-05", TZ, new Date("2026-01-05T14:00:00+05:30")))
      .toEqual({ morning: "done", afternoon: "now", evening: "none" });
  });
  it("overdue since yesterday, seen at 6 pm with nothing done", () => {
    expect(followUpSlotStates({ ...base, due: "2026-01-04T15:00:00+05:30" }, "2026-01-05", TZ, new Date("2026-01-05T18:00:00+05:30")))
      .toEqual({ morning: "missed", afternoon: "missed", evening: "now" });
  });
  it("overdue, seen at 8 am: every slot is still to come", () => {
    expect(followUpSlotStates({ ...base, due: "2026-01-04T15:00:00+05:30" }, "2026-01-05", TZ, new Date("2026-01-05T08:00:00+05:30")))
      .toEqual({ morning: "later", afternoon: "later", evening: "later" });
  });
  it("supervised from 2 pm: the closed morning slot is not needed", () => {
    expect(followUpSlotStates({ ...base, supervised_since: "2026-01-05T14:00:00+05:30", due: "2026-01-04T15:00:00+05:30" }, "2026-01-05", TZ, new Date("2026-01-05T15:00:00+05:30")))
      .toEqual({ morning: "none", afternoon: "now", evening: "later" });
  });
  it("completed at 11 am: no slot after it is needed", () => {
    expect(followUpSlotStates({ ...base, due: "2026-01-04T15:00:00+05:30", done_at: "2026-01-05T11:00:00+05:30" }, "2026-01-05", TZ, new Date("2026-01-05T16:00:00+05:30")))
      .toEqual({ morning: "none", afternoon: "none", evening: "none" });
  });
  it("not due until tomorrow, or the PC's own work: nothing is needed", () => {
    const later = new Date("2026-01-05T15:00:00+05:30");
    expect(followUpSlotStates({ ...base, due: "2026-01-06T15:00:00+05:30" }, "2026-01-05", TZ, later)).toEqual({ morning: "none", afternoon: "none", evening: "none" });
    expect(followUpSlotStates({ ...base, supervised: false, due: "2026-01-04T15:00:00+05:30" }, "2026-01-05", TZ, later)).toEqual({ morning: "none", afternoon: "none", evening: "none" });
  });
});

describe("display", () => {
  it("names how late overdue work is", () => {
    expect(pcDelayLabel({ bucket: "overdue", days_late: 2 })).toBe("T-2");
    expect(pcDelayLabel({ bucket: "overdue", days_late: 0 })).toBe("Late today");
    expect(pcDelayLabel({ bucket: "today", days_late: 0 })).toBeNull();
  });
  it("opens tasks and FMS steps", () => {
    expect(pcHomeRowPath({ task_id: "t1", instance_id: null, stage_id: null, mine: false })).toBe("/tasks?task_id=t1");
    expect(pcHomeRowPath({ task_id: null, instance_id: "i1", stage_id: "s1", mine: false })).toContain("i1");
  });
});

describe("parsePcHomeWork", () => {
  const row = {
    work_id: "w1", kind: "task", category: "delegation", task_id: "w1", stage_id: null, instance_id: null, title: "Call", reference_number: null,
    due: "2026-01-04T10:00:00+05:30", status: "pending", priority: "high", done_at: null, bucket: "overdue", result: null, days_late: 1,
    mine: false, supervised: true, supervised_since: null, doer_ids: ["u1"], doer_names: "Asha", department_names: "Sales", followed_slots: ["morning"], last_follow_up_at: null,
  };
  const page = {
    isCoordinator: true, view: "today", timezone: TZ, today: "2026-01-05",
    tabs: { today: 1, overdue: 1, pending: 0, overall: 1 },
    summary: { total: 1, done: 0, on_time: 0, late: 0, untimed: 0, pending: 0, overdue: 1, mine: 0, supervised: 1 },
    slots: { due: 1, done: 1 },
    categories: { checklist: { total: 0, overdue: 0 }, delegation: { total: 1, overdue: 1 }, fms: { total: 0, overdue: 0 } },
    rows: [row],
  };
  it("accepts the server's answer", () => {
    expect(parsePcHomeWork(page).rows[0]?.title).toBe("Call");
  });
  it("gives an empty page to a non-coordinator", () => {
    expect(parsePcHomeWork({ isCoordinator: false, view: "today", timezone: TZ, today: "2026-01-05" }).rows).toEqual([]);
  });
  it("refuses a malformed answer", () => {
    expect(() => parsePcHomeWork({ ...page, rows: [{ ...row, followed_slots: ["night"] }] })).toThrow();
    expect(() => parsePcHomeWork({ ...page, tabs: { today: 1 } })).toThrow();
  });
});

describe("the All list", () => {
  it("builds and reads its address", () => {
    expect(pcWorkPath("fms")).toBe("/tasks/coordinator?type=fms");
    expect(pcWorkPath("delegation", "overdue")).toBe("/tasks/coordinator?type=delegation&view=overdue");
    expect(pcWorkPath("checklist", "today", "2")).toBe("/tasks/coordinator?type=checklist&follow=2");
    expect(parsePcWorkSearch("?type=checklist&follow=2")).toEqual({ category: "checklist", view: "today", follow: "2" });
    expect(parsePcWorkSearch("?type=checklist&follow=9").follow).toBeNull();
    expect(parsePcWorkSearch("?type=fms&view=pending")).toEqual({ category: "fms", view: "pending", follow: null });
    expect(parsePcWorkSearch("?type=nope")).toEqual({ category: "checklist", view: "today", follow: null });
  });
  it("sends only filled filters", () => {
    expect(pcWorkPayload({ category: "fms", view: "today", flow_id: "f1", stage_key: "", query: "  " })).toEqual({ category: "fms", view: "today", flow_id: "f1" });
  });
  it("reads the server's list and refuses a malformed one", () => {
    const list = { isCoordinator: true, category: "fms", view: "today", timezone: "Asia/Kolkata", today: "2026-01-05",
      tabs: { today: 1, overdue: 1, pending: 0, overall: 1 }, flows: [{ id: "f1", name: "Repair", total: 1, overdue: 1 }],
      stages: [{ key: "collect", name: "Collect", total: 1, overdue: 1 }], people: [{ id: "u1", name: "Asha", total: 1, overdue: 1, followed_today: 0 }],
      total: 0, rows: [] };
    expect(parsePcWorkList(list).flows[0]?.name).toBe("Repair");
    expect(() => parsePcWorkList({ ...list, people: [{ id: "u1" }] })).toThrow();
    const sections = { "1": 3, "2": 0, "3": 0, done: 0, mine: 1, other: 0 };
    expect(parsePcWorkList({ ...list, follow: "1", sections }).sections?.mine).toBe(1);
    expect(() => parsePcWorkList({ ...list, follow: "4", sections })).toThrow();
    expect(parsePcWorkList({ isCoordinator: false, category: "fms", view: "today", timezone: "Asia/Kolkata", today: "2026-01-05" }).rows).toEqual([]);
  });
});
