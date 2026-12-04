import { describe, expect, it } from "vitest";
import { customerActivityTier, customerBusinessDay, customerFollowUpGroup, groupCustomerFollowUps } from "./activity";

const today = "2026-12-04";

describe("customer follow-ups", () => {
  it("counts days in India, not in the browser's zone", () => {
    // 20:00 UTC on 3 December is 01:30 on 4 December in India.
    expect(customerBusinessDay("2026-12-03T20:00:00Z")).toBe("2026-12-04");
  });

  it("shows a passed pending follow-up as overdue without changing its stored status", () => {
    const item = { status: "pending", due_at: "2026-12-01T04:30:00Z" };
    expect(customerFollowUpGroup(item, today)).toBe("overdue");
    expect(item.status).toBe("pending");
  });

  it("orders overdue, today, upcoming, then completed and cancelled, and keeps unknown statuses apart", () => {
    const groups = groupCustomerFollowUps([
      { code: "a", status: "done", due_at: "2026-11-01T04:30:00Z" },
      { code: "b", status: "pending", due_at: "2026-12-10T04:30:00Z" },
      { code: "c", status: "pending", due_at: "2026-12-04T04:30:00Z" },
      { code: "d", status: "pending", due_at: "2026-11-20T04:30:00Z" },
      { code: "e", status: "pending", due_at: "2026-11-25T04:30:00Z" },
      { code: "f", status: "cancelled", due_at: "2026-11-02T04:30:00Z" },
      { code: "g", status: "snoozed", due_at: "2026-11-02T04:30:00Z" },
      { code: "h", status: "done", due_at: "2026-11-15T04:30:00Z" },
    ], today);
    expect(groups.map((group) => group.group)).toEqual(["overdue", "today", "upcoming", "done", "cancelled", "other"]);
    expect(groups[0]!.items.map((item) => item.code)).toEqual(["d", "e"]);
    expect(groups[3]!.items.map((item) => item.code)).toEqual(["h", "a"]);
  });
});

describe("customer activity weight", () => {
  const base = { purpose: "enquiry", successful: false, products: [], follow_ups: [], appointments: [] };
  it("treats purchases, visits and orders as milestones", () => {
    expect(customerActivityTier({ ...base, kind: "purchase" })).toBe(1);
    expect(customerActivityTier({ ...base, kind: "visit" })).toBe(1);
    expect(customerActivityTier({ ...base, kind: "call", purpose: "order" })).toBe(1);
  });
  it("does not make a product enquiry a purchase", () => {
    expect(customerActivityTier({ ...base, kind: "call", successful: true, products: [{}] })).toBe(2);
  });
  it("keeps tries that did not reach the customer routine", () => {
    expect(customerActivityTier({ ...base, kind: "call" })).toBe(3);
  });
});
