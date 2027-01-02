import { useState, type ReactNode } from "react";
import { describeFmsTestEvent, fmsStageFormDefinition, type FmsStageDefinition, type FmsTestEvent, type FmsTestPerson, type FmsTestRun, type FmsTestVisit, type FormAnswer, type FormAnswers } from "@jewelos/core";
import type { FmsTestForms } from "@jewelos/data/fms/testRuns";
import { cn } from "@/lib/utils";
import type { FmsData } from "../api";

export const testTime = (value: string | undefined) => value ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "None";
const people = (value: unknown) => Array.isArray(value) ? (value as readonly FmsTestPerson[]).map((person) => person.name).join(", ") || "Nobody" : "Nobody";
const TABS = ["Input", "Output", "Logic", "Logs"] as const;

function Rows({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  const shown = rows.filter(([, value]) => value !== undefined && value !== null && value !== "");
  return shown.length ? <dl className="divide-y divide-gold/10 text-sm">{shown.map(([label, value], index) => <div className="grid grid-cols-[minmax(6rem,2fr)_3fr] gap-3 py-2" key={`${label}-${index}`}><dt className="break-words text-soft-grey">{label}</dt><dd className="min-w-0 break-words text-white">{value}</dd></div>)}</dl> : <p className="py-2 text-sm text-soft-grey">Nothing recorded</p>;
}
const Head = ({ children }: { children: ReactNode }) => <h4 className="pt-3 text-xs font-semibold text-gold-secondary">{children}</h4>;

/** One visit of one step: what it received, what it produced, why, and when. */
export function FmsTestDetails({ run, events, stage, forms, data }: { run: FmsTestRun; events: readonly FmsTestEvent[]; stage: FmsStageDefinition; forms: FmsTestForms | null; data: FmsData }) {
  const [tab, setTab] = useState<typeof TABS[number]>("Input"); const [chosen, setChosen] = useState<string | null>(null); const [raw, setRaw] = useState(false);
  const visits = run.visits.filter((visit) => visit.stageKey === stage.key);
  const visit = visits.find((item) => item.id === chosen) ?? visits.at(-1);
  const nameOf = (key: string) => run.definition.stages.find((item) => item.key === key)?.name ?? key;
  if (!visit) return <p className="py-3 text-sm text-soft-grey">This step has not been reached in this test.</p>;
  const mine = events.filter((event) => event.visitId === visit.id || (!event.visitId && event.stageKey === stage.key && (event.type === "join_waiting" || visit.visit === 1)));
  const answerRows = (source: FmsTestVisit, answers: FormAnswers): (readonly [string, ReactNode])[] => {
    const definition = run.definition.stages.find((item) => item.key === source.stageKey); const linked = definition?.formTemplateId ? forms?.forms[definition.formTemplateId] : undefined;
    const form = linked && definition ? fmsStageFormDefinition(definition, linked) ?? linked : undefined;
    const show = (key: string, value: FormAnswer): string => {
      const field = form?.fields.find((item) => item.key === key);
      if (Array.isArray(value)) return value.map((item) => show(key, item as FormAnswer)).join(", ");
      if (typeof value === "boolean") return value ? "Yes" : "No";
      if (field?.type === "file" || value !== null && typeof value === "object") return "Stand-in file or entry";
      const id = String(value);
      return field?.type === "user_dropdown" ? data.users.find((user) => user.id === id)?.employee_name ?? "Employee" : field?.type === "branch_dropdown" ? data.branches.find((branch) => branch.id === id)?.name ?? id
        : field?.type === "department_dropdown" ? data.departments.find((department) => department.id === id)?.name ?? id : field?.options?.find((option) => option.value === id)?.label ?? id;
    };
    return Object.entries(answers).flatMap(([key, value]) => value === undefined || value === null ? [] : [[key, value] as const]).map(([key, value]) => [form?.fields.find((field) => field.key === key)?.label ?? key, show(key, value)] as const);
  };
  const before = visit.path.flatMap((id) => run.visits.find((item) => item.id === id && item.id !== visit.id) ?? []);
  const input = run.inputs.find((item) => (item.stageKey === stage.key || item.kind === "start" && visit.visit === 1) && (item.visit ?? 1) === visit.visit && (item.kind === "submit" || item.kind === "start") && item.stageKey === stage.key);
  const assigned = mine.find((event) => event.type === "assignment_resolved")?.detail; const routes = mine.filter((event) => event.type === "route_selected");
  const conditions = mine.filter((event) => event.type === "condition_evaluated"); const effects = mine.filter((event) => event.type === "effect_simulated");
  const began = mine[0]; const ended = mine.filter((event) => event.type === "stage_completed" || event.type === "stage_failed").at(-1);
  const effective = Array.isArray(assigned?.effective) ? assigned.effective as readonly (FmsTestPerson & { working?: string; availability?: string })[] : [];
  return <section aria-label={`Details of ${stage.name}`} className="space-y-2">
    {visits.length > 1 ? <div className="flex flex-wrap gap-1" role="group" aria-label="Visits">{visits.map((item) => <button aria-pressed={item.id === visit.id} className={cn("min-h-9 rounded-lg border px-3 text-xs font-semibold", item.id === visit.id ? "border-gold bg-gold/15 text-gold-secondary" : "border-gold/20 text-champagne")} key={item.id} onClick={() => setChosen(item.id)} type="button">Visit {item.visit}</button>)}</div> : null}
    <div className="flex items-center gap-1 border-b border-gold/15" role="tablist">{TABS.map((item) => <button aria-selected={tab === item} className={cn("min-h-10 border-b-2 px-3 text-sm font-semibold", tab === item ? "border-gold text-gold-secondary" : "border-transparent text-soft-grey")} key={item} onClick={() => setTab(item)} role="tab" type="button">{item}</button>)}
      <button aria-pressed={raw} className="ml-auto min-h-10 px-2 text-xs font-semibold text-soft-grey hover:text-gold-secondary" onClick={() => setRaw((value) => !value)} type="button">JSON</button></div>
    {raw ? <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-charcoal p-3 text-xs text-champagne">{JSON.stringify(tab === "Input" ? { before: before.map(({ stageKey, visit: number, answers, outcome }) => ({ stageKey, visit: number, answers, outcome })), input } : tab === "Output" ? { visit, routes: routes.map((event) => event.detail), effects: effects.map((event) => event.detail) } : tab === "Logic" ? { conditions: conditions.map((event) => event.detail), assigned } : mine, null, 2)}</pre>
      : tab === "Input" ? <>
        {input?.reused ? <p className="w-fit rounded-full bg-tint-gold px-2.5 py-1 text-xs font-semibold text-tint-gold-ink">Reused input, newly evaluated</p> : null}
        <Rows rows={[["Assigned to", people(visit.people)], ["Came from", before.length ? nameOf(before.at(-1)!.stageKey) : "Start of the workflow"]]} />
        {before.map((item) => item.answers || item.outcome ? <div key={item.id}><Head>{nameOf(item.stageKey)}{item.visit > 1 ? ` · visit ${item.visit}` : ""}</Head><Rows rows={[...(item.outcome ? [["Decision", item.outcome] as const] : []), ...(item.answers ? answerRows(item, item.answers) : [])]} /></div> : null)}
      </> : tab === "Output" ? <>
        <Rows rows={[["Status", visit.status.replaceAll("_", " ")], ["Decision", visit.outcome], ["Remark", visit.remark], ["Continues to", routes.map((event) => nameOf(String(event.detail.targetKey))).join(", ")], ["Due", testTime(visit.dueAt)], ["Completed", visit.finishedAt ? testTime(visit.finishedAt) : undefined]]} />
        {visit.answers ? <><Head>Accepted answers</Head><Rows rows={answerRows(visit, visit.answers)} /></> : null}
        {effects.length ? <><Head>In live work · simulated here</Head><ul className="space-y-1 text-sm text-champagne">{effects.map((event) => <li key={event.seq}>{describeFmsTestEvent(event, nameOf)}</li>)}</ul></> : null}
      </> : tab === "Logic" ? <>
        {assigned ? <><Head>Assignment</Head><Rows rows={[["Method", String(assigned.method ?? "").replaceAll("_", " ")], ["Taken from", assigned.sourceKey ? nameOf(String(assigned.sourceKey)) : undefined], ["Configured", Array.isArray(assigned.candidates) && assigned.candidates.length ? people(assigned.candidates) : undefined], ["Chosen", people(assigned.selected)],
          ["Works on it", effective.map((person) => `${person.name}${person.availability && person.availability !== "present" ? ` (${person.availability.replaceAll("_", " ")})` : ""}`).join(", ")], ["Cover", assigned.covered ? "The chosen employee is away, so the cover rules applied" : "Not needed"]]} /></> : null}
        <Head>Routes</Head>{conditions.length ? <ol className="space-y-2">{conditions.map((event) => { const taken = routes.some((route) => route.detail.ruleId && route.detail.ruleId === event.detail.ruleId); return <li className={cn("rounded-xl border p-3 text-sm", taken ? "border-success/50 text-white" : "border-gold/15 text-champagne")} key={event.seq}><p className="font-semibold">{event.detail.targetKey ? nameOf(String(event.detail.targetKey)) : "No destination"}{taken ? " · taken" : ""}</p><p className="text-xs">{describeFmsTestEvent(event, nameOf)}</p></li>; })}</ol> : <p className="text-sm text-soft-grey">{routes.length ? "One way on, with no condition" : "No route evaluated"}</p>}
        {visit.status === "skipped" ? <p className="text-sm text-champagne">{describeFmsTestEvent(mine.find((event) => event.type === "stage_skipped") ?? mine[0]!, nameOf)}</p> : null}
      </> : <>
        <Rows rows={[["Started", testTime(visit.startedAt)], ["Evaluation", began && ended ? `${Math.max(0, new Date(ended.recordedAt).getTime() - new Date(mine.filter((event) => event.type === "form_validated").at(-1)?.recordedAt ?? began.recordedAt).getTime())} ms` : undefined], ["Visit", visit.visit], ["Trace", <code className="break-all text-xs" key="trace">{run.id.slice(0, 8)}·{visit.id.slice(0, 8)}</code>]]} />
        <ol className="space-y-1 text-sm">{mine.map((event) => <li className={event.type === "stage_failed" ? "text-danger" : "text-champagne"} key={event.seq}><span className="mr-2 text-xs tabular-nums text-soft-grey">{event.seq}</span>{describeFmsTestEvent(event, nameOf)}</li>)}</ol>
      </>}
  </section>;
}
