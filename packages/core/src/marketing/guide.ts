/**
 * How a campaign is followed from the idea to the report (owner brief 2026-12-24). The five parts and the next useful
 * action are worked out here from what is recorded, so every page and every refresh says the same; nothing is stored.
 */
import { addDays, standing, workGroup, type Campaign, type CampaignRow, type Kind, type OutcomeKey, type Result, type State, type Work } from "./model.ts";

export type PhaseId = "define" | "plan" | "ready" | "run" | "close";
export type PhaseStatus = "todo" | "active" | "ready" | "blocked" | "done";
export type Phase = Readonly<{ id: PhaseId; label: string; status: PhaseStatus; note: string }>;
export const PHASE_LABEL: Readonly<Record<PhaseId, string>> = { define: "Define", plan: "Plan", ready: "Get ready", run: "Run and track", close: "Results and close" };
export const PHASE_STATUS: Readonly<Record<PhaseStatus, State>> = {
  todo: { text: "Not started", tone: "muted" }, active: { text: "In progress", tone: "gold" }, ready: { text: "Ready", tone: "gold" }, blocked: { text: "Blocked", tone: "danger" }, done: { text: "Done", tone: "success" },
};
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The five parts. They are not a chain: activities run side by side, so several parts can be in progress. */
export function campaignPhases(row: CampaignRow): readonly Phase[] {
  const begun = row.state !== "upcoming";
  const planned = row.activities_n > 0 && row.waiting === 0;
  const plan: PhaseStatus = planned ? "done" : row.activities_n > 0 || row.items > 0 ? "active" : "todo";
  const readyLeft = row.ready - row.ready_done;
  const ready: PhaseStatus = !readyLeft ? planned || row.ready ? "done" : "todo" : begun && row.must_open ? "blocked" : row.ready_done || planned ? "active" : "todo";
  const runLeft = row.items - row.done + row.run_steps - row.run_steps_done;
  const run: PhaseStatus = row.problems ? "blocked" : planned && !runLeft && row.items > 0 ? "done" : row.started || row.done || row.run_steps_done ? "active" : ready === "done" && planned ? "ready" : "todo";
  const closeLeft = row.close_steps - row.close_steps_done;
  const close: PhaseStatus = row.closed ? "done" : row.state === "finished" && run === "done" && ready === "done" ? "ready" : row.close_steps_done || row.recorded.length ? "active" : "todo";
  const defined = row.defined || !row.whole;
  return [
    { id: "define", label: PHASE_LABEL.define, status: defined ? "done" : "active", note: defined ? "Offer, stores and dates are set" : "The offer or the goal is missing" },
    { id: "plan", label: PHASE_LABEL.plan, status: plan, note: !row.activities_n ? "No activity chosen yet" : row.waiting ? `${count(row.waiting, "activity needs", "activities need")} a plan` : count(row.items, "thing agreed", "things agreed") },
    { id: "ready", label: PHASE_LABEL.ready, status: ready, note: readyLeft ? row.must_open ? `${row.must_open} to confirm, ${readyLeft} left in all` : `${readyLeft} left of ${row.ready}` : row.ready ? "Everything is ready" : "Nothing to prepare" },
    { id: "run", label: PHASE_LABEL.run, status: run, note: row.problems ? `${row.problems} blocked` : row.items ? `${row.done} of ${row.items} delivered` : "Nothing agreed yet" },
    { id: "close", label: PHASE_LABEL.close, status: close, note: row.closed ? "Closed" : closeLeft ? count(closeLeft, "task left", "tasks left") : row.recorded.length ? "Results are being entered" : "Results not recorded yet" },
  ];
}
/** The part to look at first: the earliest one that is not finished. Null for a cancelled campaign. */
export function currentPhase(row: CampaignRow): Phase | null {
  if (row.state === "cancelled") return null;
  const phases = campaignPhases(row);
  return phases.find((phase) => phase.status !== "done") ?? phases[4]!;
}

/** Why a campaign needs somebody, in words; empty when it does not. */
export function campaignAttention(row: CampaignRow): readonly string[] {
  if (row.closed || row.state === "cancelled") return [];
  return [row.problems ? `${row.problems} blocked` : "", row.late ? `${row.late} late` : "", row.state !== "upcoming" && row.waiting ? `${row.waiting} without a plan` : "", row.state !== "upcoming" && row.must_open ? `${row.must_open} to confirm` : "",
    row.steps_late ? count(row.steps_late, "late task", "late tasks") : "", row.state === "finished" ? "ended, not closed" : ""].filter(Boolean);
}
export type CampaignGroup = "active" | "upcoming" | "attention" | "closed";
/** Needs attention comes on top of where a campaign is in time, so one can be in two groups. */
export const inCampaignGroup = (row: CampaignRow, group: CampaignGroup): boolean => group === "attention" ? campaignAttention(row).length > 0
  : group === "closed" ? row.closed || row.state === "cancelled" : !row.closed && (group === "upcoming" ? row.state === "upcoming" : row.state === "running" || row.state === "finished");

/** A campaign's plans, promised work and checklist as the same lines that My work and the calendar show. */
export function campaignWork(campaign: Campaign, today: string): readonly Work[] {
  const base = { campaign_id: campaign.id, campaign: campaign.name, is_done: false, done_on: null, is_late: false, has_problem: false, problem: null, promised: 0, delivered: 0, can_open: true, skipped: false, started: false, is_short: false, on_time: false, place: null, held: null, held_by: null, units: [], branch_id: null, level: "task" as const };
  return campaign.activities.flatMap((activity): readonly Work[] => {
    const shared = { ...base, activity_id: activity.id, activity: activity.name, side: activity.side, agency_id: activity.agency_id };
    const holds = activity.steps.filter((step) => step.level === "must" && !step.done && !step.skipped && (step.stage === "plan" || step.stage === "ready"));
    const planDue = activity.due_on && activity.due_on < campaign.start ? activity.due_on : campaign.start;
    const plan: readonly Work[] = activity.items.length ? [] : [{ ...shared, what: "plan", stage: "plan", id: activity.id, version: activity.version, title: activity.name, owner_id: activity.owner_id, due_on: planDue, first_due: null, is_late: planDue < today, can_do: activity.can_edit }];
    return [
      ...plan,
      ...activity.items.map((item): Work => ({
        ...shared, what: "item", stage: "run", id: item.id, version: item.version, title: item.name, owner_id: item.owner_id, branch_id: item.branch_id, due_on: item.due_on, first_due: item.first_due, done_on: item.done_on, is_done: item.is_done, is_late: item.is_late, has_problem: item.has_problem, problem: item.problem,
        started: item.started || item.outputs.some((output) => output.done > 0), is_short: item.is_short, on_time: item.on_time, place: item.place, held: item.is_done || !holds.length ? null : holds.map((step) => step.title).join(", "), held_by: item.is_done ? null : holds[0]?.owner_id ?? null, units: item.outputs,
        promised: item.outputs.reduce((sum, output) => sum + output.qty, 0), delivered: item.outputs.reduce((sum, output) => sum + Math.min(output.done, output.qty), 0), can_do: item.can_do,
      })),
      ...activity.steps.filter((step) => step.level !== "tip").map((step): Work => ({
        ...shared, what: "step", stage: step.stage === "plan" ? "ready" : step.stage, level: step.level, id: step.id, version: step.version, title: step.title, owner_id: step.owner_id, due_on: step.due_on, first_due: step.due_on, done_on: step.done_on, is_done: step.done || step.skipped, skipped: step.skipped, is_late: step.late, on_time: step.done && !!step.done_on && !!step.due_on && step.done_on <= step.due_on, can_do: step.can_do,
      })),
    ];
  });
}

export type MyGroup = "late" | "today" | "week" | "stuck" | "later" | "done";
/** Where a line stands in My work. What waits for somebody else is kept apart, unless it is already late. */
export function myWorkGroup(work: Pick<Work, "is_done" | "due_on" | "has_problem" | "held">, today: string): MyGroup {
  const group = workGroup(work, today);
  if (group === "done") return "done";
  return work.has_problem || (work.held && group !== "late") ? "stuck" : group;
}
/** Work to do now, not only planned: late, due within a week, or begun. A plan that is missing always is. */
export const isDueNow = (work: Pick<Work, "is_done" | "due_on" | "has_problem" | "held" | "what" | "started">, today: string): boolean =>
  !work.is_done && !work.has_problem && !(work.held && !(work.due_on && work.due_on < today)) && (work.what === "plan" || work.started || (!!work.due_on && work.due_on <= addDays(today, 7)));

const rank = (work: Work) => work.what === "plan" ? 0 : work.level === "must" ? 1 : 2;
/** Missing plans first, then what must be confirmed, then by day. */
export const byUrgency = (a: Work, b: Work): number => rank(a) - rank(b) || (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999") || a.title.localeCompare(b.title);

const weight = (work: Work) => work.is_done ? 6 : (work.has_problem ? 0 : work.is_late ? 1 : work.started ? 2 : 3) + (work.what === "step" ? 1.5 : 0);
/** The order inside one day: what is blocked, late or half done first, what is done last. */
export const byNeed = (a: Work, b: Work): number => weight(a) - weight(b) || a.campaign.localeCompare(b.campaign) || a.title.localeCompare(b.title);

export type NextStep =
  | Readonly<{ kind: "define" | "activities" | "results" | "close" }>
  | Readonly<{ kind: "work"; work: Work; now: boolean; more: number }>
  | Readonly<{ kind: "wait"; work: Work; for: string | null; more: number }>
  | Readonly<{ kind: "none" }>;
/** The one thing this person can usefully do next in a campaign, or who it is waiting for. */
export function nextStep(campaign: Campaign, today: string): NextStep {
  if (campaign.closed || campaign.state === "cancelled") return { kind: "none" };
  if (campaign.can_plan && !campaign.defined) return { kind: "define" };
  if (campaign.can_plan && !campaign.activities.length) return { kind: "activities" };
  const open = campaignWork(campaign, today).filter((work) => !work.is_done).sort(byUrgency);
  const mine = open.filter((work) => work.can_do && !work.has_problem);
  const now = mine.filter((work) => isDueNow(work, today));
  if (now.length) return { kind: "work", work: now[0]!, now: true, more: now.length - 1 };
  const stuck = open.filter((work) => work.has_problem || work.held);
  const later = mine.filter((work) => !work.held).sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999"));
  if (stuck.length) return { kind: "wait", work: stuck[0]!, for: stuck[0]!.held ? stuck[0]!.held_by : stuck[0]!.owner_id, more: stuck.length - 1 };
  if (later.length) return { kind: "work", work: later[0]!, now: false, more: later.length - 1 };
  if (open.length) return { kind: "wait", work: open[0]!, for: open[0]!.owner_id, more: open.length - 1 };
  if (!campaign.can_plan) return { kind: "none" };
  if (!campaign.recorded.length && !campaign.no_results_reason) return { kind: "results" };
  return campaign.end <= today ? { kind: "close" } : { kind: "none" };
}

/** What a campaign still needs before it can be closed. The database checks the same. */
export function closeReview(campaign: Campaign, today: string) {
  const open = campaignWork(campaign, today).filter((work) => !work.is_done);
  return {
    running: campaign.end > today, deliveries: open.filter((work) => work.what === "item"), plans: open.filter((work) => work.what === "plan"), confirm: open.filter((work) => work.what === "step" && work.level === "must"),
    tasks: open.filter((work) => work.what === "step" && work.level === "task"), short: campaign.activities.flatMap((activity) => activity.items.filter((item) => item.is_short)), measured: campaign.recorded.length > 0,
  };
}

/** The campaigns that a list of work belongs to, each once, by name. */
export const campaignOptions = (rows: readonly Pick<Work, "campaign_id" | "campaign">[]) => [...new Map(rows.map((row) => [row.campaign_id, row.campaign])).entries()].map(([id, name]) => ({ id, name, active: true })).sort((a, b) => a.name.localeCompare(b.name));

/** "20 of 30 Banners"; unlike things are listed, never added up. */
export const unitsText = (units: Work["units"]): string => units.map((unit) => `${Number(unit.done)} of ${Number(unit.qty)} ${unit.name}`).join(" · ");
/** What is still missing, thing by thing: three stories too many are not a reel. */
export const missingText = (units: Work["units"]): string => units.filter((unit) => unit.done < unit.qty).map((unit) => `${unit.name} (${Number(unit.qty - unit.done)})`).join(", ");
export const workState = (work: Work): State => work.what === "plan" ? work.is_late ? { text: "Late", tone: "danger" } : { text: "Plan missing", tone: "warning" } : standing(work);

/** Numbers entered for the whole campaign and again for single activities: they are added up, so the same visitor may be counted twice. */
export function countedTwice(results: readonly Result[]): readonly OutcomeKey[] {
  const keys = (rows: readonly Result[]) => new Set(rows.flatMap((row) => row.recorded.filter((key) => (row[key] ?? 0) > 0)));
  const whole = keys(results.filter((row) => row.activity_id === null)); const parts = keys(results.filter((row) => row.activity_id !== null));
  return [...whole].filter((key) => parts.has(key));
}

export type PlanPreview = Readonly<{ kind: string; lines: number; needsPlan: boolean; tasks: readonly Readonly<{ title: string; due: string; must: boolean }>[] }>;
/** What creating a campaign with these activities will ask for: the same days as the database works out. */
export function previewPlan(kinds: readonly Kind[], dates: Readonly<{ start: string; end: string; key: string | null }>, stores: number, today: string): readonly PlanPreview[] {
  const on = (from: "start" | "key" | "end", days: number) => { const date = addDays(from === "end" ? dates.end : from === "key" ? dates.key ?? dates.start : dates.start, days); return date < today ? today : date; };
  return kinds.map((kind) => {
    const lines = (kind.per_store ? stores : 0) + (kind.first_items?.length ?? 0);
    return { kind: kind.name, lines, needsPlan: lines === 0, tasks: kind.steps.filter((step) => step.level !== "tip").map((step) => ({ title: step.title, due: on(step.from, step.days), must: step.level === "must" })) };
  });
}
