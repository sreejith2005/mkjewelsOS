/**
 * How the customer page orders follow-ups and weighs activity. Presentation
 * rules only: stored statuses are never changed here (a pending follow-up
 * whose date has passed stays pending; it is shown as overdue).
 */

/** Follow-ups and the list's "Follow-up due" filter count days in India. */
export const CUSTOMER_BUSINESS_TIME_ZONE = "Asia/Kolkata";

/** The business day of a moment, as YYYY-MM-DD. */
export function customerBusinessDay(at: string | number | Date): string {
  return new Date(at).toLocaleDateString("en-CA", { timeZone: CUSTOMER_BUSINESS_TIME_ZONE });
}

export type CustomerFollowUpGroup = "overdue" | "today" | "upcoming" | "done" | "cancelled" | "other";
export const CUSTOMER_FOLLOW_UP_GROUP_LABELS: Record<CustomerFollowUpGroup, string> = {
  overdue: "Overdue", today: "Due today", upcoming: "Upcoming", done: "Completed", cancelled: "Cancelled", other: "Other",
};
const GROUP_ORDER: readonly CustomerFollowUpGroup[] = ["overdue", "today", "upcoming", "done", "cancelled", "other"];

/** Which group a follow-up belongs to (statuses from migration 0406: pending, done, cancelled). */
export function customerFollowUpGroup(item: Readonly<{ status: string; due_at: string }>, today: string): CustomerFollowUpGroup {
  if (item.status === "pending") {
    const day = customerBusinessDay(item.due_at);
    return day < today ? "overdue" : day === today ? "today" : "upcoming";
  }
  if (item.status === "done") return "done";
  if (item.status === "cancelled") return "cancelled";
  // A status this screen does not know yet is shown apart, never hidden or guessed.
  return "other";
}

/**
 * Follow-ups grouped for action: overdue (oldest first), due today, upcoming
 * (soonest first), then completed and cancelled (newest first). Empty groups
 * are left out.
 */
export function groupCustomerFollowUps<T extends Readonly<{ status: string; due_at: string }>>(items: readonly T[], today: string): { group: CustomerFollowUpGroup; items: T[] }[] {
  const groups = new Map<CustomerFollowUpGroup, T[]>();
  for (const item of items) {
    const key = customerFollowUpGroup(item, today);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return GROUP_ORDER.filter((key) => groups.has(key)).map((group) => {
    const list = [...groups.get(group)!];
    const ascending = group === "overdue" || group === "today" || group === "upcoming";
    list.sort((a, b) => ascending ? a.due_at.localeCompare(b.due_at) : b.due_at.localeCompare(a.due_at));
    return { group, items: list };
  });
}

/**
 * How much weight a contact gets on the Timeline:
 * 1, a milestone: a purchase (purpose purchase or the billing software), a store or exhibition visit, or an order;
 * 2, a conversation that went somewhere: the customer was reached, products came up, or a follow-up or appointment was made;
 * 3, routine: a try that did not reach them, or a contact with nothing more recorded.
 */
export type CustomerActivityTier = 1 | 2 | 3;
export function customerActivityTier(entry: Readonly<{
  kind?: string | undefined; purpose: string; successful: boolean; products: readonly unknown[]; follow_ups: readonly unknown[]; appointments: readonly unknown[];
}>): CustomerActivityTier {
  if (entry.kind === "purchase" || entry.kind === "visit" || entry.purpose === "purchase" || entry.purpose === "order") return 1;
  if (entry.successful || entry.products.length > 0 || entry.follow_ups.length > 0 || entry.appointments.length > 0) return 2;
  return 3;
}
