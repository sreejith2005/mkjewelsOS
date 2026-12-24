/** What the marketing_simple_* functions (migrations 0578 and 0610) return, and the small rules the screens share. */
export type Side = "online" | "offline";
export type Output = Readonly<{ id: string; name: string; qty: number; done: number }>;
export type Proof = Readonly<{ id: string; kind: "file" | "link"; title: string; url: string | null; mime: string | null; mine: boolean }>;
export type Item = Readonly<{
  id: string; version: number; name: string; branch_id: string | null; place: string | null; link: string | null; owner_id: string | null; due_on: string | null; first_due: string | null; done_on: string | null;
  started: boolean; is_done: boolean; is_short: boolean; is_late: boolean; on_time: boolean; has_problem: boolean; problem: string | null; done_note: string | null; note: string | null; fee: number | null; visitors_expected: number | null;
  can_edit: boolean; can_do: boolean; outputs: readonly Output[]; files: readonly Proof[];
}>;
/** The part of a campaign a checklist entry belongs to. */
export type Stage = "plan" | "ready" | "run" | "close";
/** "must": a fact a person confirms (permission, usage rights). "task": work. "tip": guidance that nobody ticks. */
export type StepLevel = "must" | "task" | "tip";
export type Step = Readonly<{
  id: string; version: number; title: string; owner_id: string | null; due_on: string | null; done: boolean; late: boolean; can_do: boolean;
  stage: Stage; level: StepLevel; skipped: boolean; auto: boolean; auto_done: boolean; outcome_note: string | null; done_on: string | null;
}>;
export type Activity = Readonly<{
  id: string; version: number; name: string; kind_id: string | null; side: Side; agency_id: string | null; owner_id: string | null; due_on: string | null; note: string | null; budget: number | null; spent: number | null;
  can_edit: boolean; items: readonly Item[]; steps: readonly Step[];
}>;
export type OutcomeKey = "views" | "enquiries" | "visitors" | "customers" | "sales";
export type Outcome = Readonly<{ views: number; enquiries: number; visitors: number; customers: number; sales: number | null }>;
export type Result = Outcome & Readonly<{ id: string; version: number; activity_id: string | null; on: string; note: string | null; can_edit: boolean; recorded: readonly OutcomeKey[] }>;
export type Goals = Readonly<Partial<Record<Exclude<OutcomeKey, "views">, number>>>;
export type CampaignRow = Outcome & Readonly<{
  id: string; name: string; start: string; end: string; key_date: string | null; branch_ids: readonly string[]; owner_id: string | null; state: "upcoming" | "running" | "finished" | "cancelled";
  items: number; done: number; late: number; problems: number; short: number; on_time: number; waiting: number; online: number; online_done: number; offline: number; offline_done: number; budget: number | null; spent: number | null;
  /** Closed is what a person decided. `whole`: this person sees all of the campaign, not only their part. */
  closed: boolean; whole: boolean; defined: boolean; activities_n: number; started: number;
  ready: number; ready_done: number; run_steps: number; run_steps_done: number; close_steps: number; close_steps_done: number; must_open: number; steps_late: number;
  /** The numbers somebody entered: a zero is a result, a missing one is not recorded. */
  recorded: readonly OutcomeKey[]; targets: Goals; no_results_reason: string | null;
}>;
export type Campaign = CampaignRow & Readonly<{ version: number; offer: string | null; objective: string | null; wanted_action: string | null; close_note: string | null; closed_on: string | null; can_shorten: boolean; can_plan: boolean; found: string; activities: readonly Activity[]; results: readonly Result[] }>;
export type KindStep = Readonly<{ title: string; from: "start" | "key" | "end"; days: number; code?: string; stage?: Stage; level?: StepLevel; replaces?: readonly string[] }>;
/** One line of what the shorter checklist would change. */
export type ShorterLine = Readonly<{ what: "add" | "drop" | "keep"; activity: string; title: string; level: StepLevel; due_on: string | null }>;
export type Kind = Readonly<{ id: string; version: number; side: Side; name: string; item_word: string; per_store: boolean; asks_place: boolean; asks_visitors: boolean; outputs: readonly string[]; first_items?: readonly Readonly<{ name: string; from: KindStep["from"]; days: number }>[]; due_from?: KindStep["from"]; due_days?: number; steps: readonly KindStep[]; sort_order: number; is_active: boolean }>;
export type Choice = Readonly<{ id: string; name: string; active: boolean }>;
export type MarketingStart = Readonly<{
  me: string; today: string; sees_all: boolean; sees_money: boolean; can: Readonly<Record<"manage" | "finance" | "export" | "settings", boolean>>; reminders: boolean | null;
  kinds: readonly Kind[]; agencies: readonly Choice[]; branches: readonly Choice[]; people: readonly Choice[];
}>;
/** One line of My work: promised work, a plan that still has to be written, or a checklist step. */
export type Work = Readonly<{
  what: "item" | "plan" | "step"; id: string; version: number; title: string; campaign_id: string; campaign: string; activity_id: string; activity: string; side: Side; agency_id: string | null; owner_id: string | null; branch_id: string | null;
  due_on: string | null; done_on: string | null; is_done: boolean; is_late: boolean; has_problem: boolean; problem: string | null; promised: number; delivered: number; can_open: boolean; can_do: boolean;
  stage: Stage; level: StepLevel; skipped: boolean; started: boolean; is_short: boolean; on_time: boolean; first_due: string | null; place: string | null;
  /** What has to be confirmed before this can go ahead, and whose turn that is. */
  held: string | null; held_by: string | null; units: readonly Readonly<{ name: string; qty: number; done: number }>[];
}>;
export type MarketingHome = Readonly<{ campaigns: readonly CampaignRow[]; late: number; today: number; week: number; problems: number; attention: readonly Work[] }>;
export type Agency = Readonly<{
  id: string; version: number; name: string; services: string | null; contact_person: string | null; phone: string | null; email: string | null; remarks: string | null; ended: boolean; items: number; done: number; late: number; short: number; on_time: number;
  open: readonly Readonly<{ id: string; name: string; activity: string; campaign_id: string; campaign: string; due_on: string | null; late: boolean }>[];
}>;
export type KindResult = Outcome & Readonly<{ name: string; side: Side; items: number; done: number; late: number; on_time: number; spent: number | null }>;
export type Spend = Readonly<{ id: string; version: number; campaign_id: string | null; campaign: string | null; activity_id: string | null; activity: string | null; agency_id: string | null; vendor: string | null; title: string; amount: number; on: string; paid_on: string | null }>;

export type State = Readonly<{ text: string; tone: "muted" | "neutral" | "gold" | "success" | "warning" | "danger" }>;
type Standing = Readonly<{ is_done: boolean; is_short: boolean; on_time: boolean; has_problem: boolean; is_late: boolean; started: boolean; skipped?: boolean; held?: string | null }>;
/** One word for where a piece of work stands, the same on every page. Done with less than promised is said, never hidden. */
export function standing(work: Standing): State {
  if (work.is_done) return work.skipped ? { text: "Not needed", tone: "muted" } : work.is_short ? { text: "Done, less than promised", tone: "warning" } : work.on_time ? { text: "Done", tone: "success" } : { text: "Done late", tone: "warning" };
  if (work.has_problem) return { text: "Blocked", tone: "danger" };
  if (work.is_late) return { text: work.started ? "Late, partly done" : "Late", tone: "danger" };
  if (work.started) return { text: "In progress", tone: "gold" };
  return work.held ? { text: "Waiting", tone: "warning" } : { text: "Not started", tone: "neutral" };
}
export const itemState = (item: Pick<Item, "is_done" | "is_short" | "on_time" | "has_problem" | "is_late" | "started" | "outputs">): State =>
  standing({ ...item, started: item.started || item.outputs.some((output) => output.done > 0) });
export function activityState(activity: Pick<Activity, "items">): State {
  const items = activity.items;
  if (!items.length) return { text: "Plan not added yet", tone: "warning" };
  if (items.every((item) => item.is_done)) return items.some((item) => item.is_short) ? { text: "Done, less than promised", tone: "warning" } : { text: "Done", tone: "success" };
  if (items.some((item) => item.has_problem)) return { text: "Blocked", tone: "danger" };
  if (items.some((item) => item.is_late)) return { text: "Late", tone: "danger" };
  return items.some((item) => item.is_done || item.started || item.outputs.some((output) => output.done > 0)) ? { text: "In progress", tone: "gold" } : { text: "Not started", tone: "neutral" };
}
/** Where a campaign is in time and in work. A last day that passed is "ended"; only a person closes a campaign. */
export function campaignState(row: Pick<CampaignRow, "state" | "closed">): State {
  if (row.state === "cancelled") return { text: "Cancelled", tone: "muted" };
  if (row.closed) return { text: "Closed", tone: "success" };
  return row.state === "running" ? { text: "Running now", tone: "gold" } : row.state === "upcoming" ? { text: "Coming up", tone: "neutral" } : { text: "Ended, not closed", tone: "warning" };
}

/** One line of work in words: "Pole banners: SV Road". */
export const workTitle = (work: Pick<Work, "what" | "title" | "activity">): string =>
  work.what === "plan" ? `Add the plan: ${work.title}` : work.what === "item" && work.activity !== work.title ? `${work.activity}: ${work.title}` : work.title;

/** A whole percentage, rounded down so that 100 means all of it; null when there is nothing to measure. */
export function percent(part: number, whole: number): number | null {
  return whole > 0 ? Math.floor((Math.min(part, whole) * 100) / whole) : null;
}

/** The promised numbers of several items added by name: three influencers with 2 reels each are 6 reels. */
export function totalOutputs(items: readonly Pick<Item, "outputs">[]): readonly Readonly<{ name: string; qty: number; done: number }>[] {
  const totals = new Map<string, { name: string; qty: number; done: number }>();
  for (const output of items.flatMap((item) => item.outputs)) {
    const key = output.name.trim().toLowerCase();
    const total = totals.get(key) ?? { name: output.name, qty: 0, done: 0 };
    total.qty += output.qty; total.done += Math.min(output.done, output.qty);
    totals.set(key, total);
  }
  return [...totals.values()];
}

export type WorkGroup = "late" | "today" | "week" | "later" | "done";
export const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export function workGroup(work: Pick<Work, "is_done" | "due_on">, today: string): WorkGroup {
  if (work.is_done) return "done";
  if (!work.due_on) return "later";
  return work.due_on < today ? "late" : work.due_on === today ? "today" : work.due_on <= addDays(today, 7) ? "week" : "later";
}

export type PeriodId = "month" | "quarter" | "year" | "last_year" | "all";
/** Periods for Results. The year runs from April to March. */
export function periodRange(period: PeriodId, today: string): Readonly<{ from: string | null; to: string | null }> {
  if (period === "all") return { from: null, to: null };
  const year = Number(today.slice(0, 4)); const month = Number(today.slice(5, 7));
  if (period === "month") return { from: `${today.slice(0, 8)}01`, to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
  if (period === "quarter") return { from: new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10), to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
  const first = (month < 4 ? year - 1 : year) - (period === "last_year" ? 1 : 0);
  return { from: `${first}-04-01`, to: `${first + 1}-03-31` };
}

/** A text that a spreadsheet must not read as a formula. */
export function safeCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
