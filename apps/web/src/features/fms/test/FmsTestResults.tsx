import { useState } from "react";
import { checkFmsTestExpectations, describeFmsTestResult, fmsTestCoverage, FMS_TERMINAL_OUTCOMES, FMS_TEST_EFFECTS, fmsTerminalOutcomeLabel, type FmsFlowDefinition, type FmsTestEvent, type FmsTestExpectation, type FmsTestRun, type FmsTestRunSummary } from "@jewelos/core";
import { Button, Field, Notice } from "@/components/ui";
import { Trash2 } from "@/components/icons";
import type { FmsData } from "../api";

const VERDICT = { passed: "Passed", failed: "Failed", waiting: "Waiting for input", blocked: "Blocked" } as const;
const VERDICT_TONE = { passed: "text-success", failed: "text-danger", waiting: "text-warning", blocked: "text-soft-grey" } as const;

export function describeExpectation(item: FmsTestExpectation, name: (key: string) => string, data: FmsData): string {
  switch (item.kind) {
    case "reached": return `${name(item.stageKey)} is reached`; case "not_reached": return `${name(item.stageKey)} is not reached`;
    case "route": return `${name(item.stageKey)} continues to ${name(item.targetKey)}`; case "assignee": return `${name(item.stageKey)} goes to ${data.users.find((user) => user.id === item.userId)?.employee_name ?? "the employee"}`;
    case "answer": return `${name(item.stageKey)}: ${item.fieldKey} is ${item.value}`; case "due": return `${name(item.stageKey)} is due on ${item.date}`;
    case "outcome": return `Ends as ${fmsTerminalOutcomeLabel(item.outcome as never)}`; case "no_effect": return `${FMS_TEST_EFFECTS[item.effect]?.replace("Would", "Does not") ?? item.effect}`;
  }
}

/** What this run showed, what its scenario expected, and what no test has covered yet. */
export function FmsTestResults({ run, events, runs, definition, data }: { run: FmsTestRun | null; events: readonly FmsTestEvent[]; runs: readonly FmsTestRunSummary[]; definition: FmsFlowDefinition; data: FmsData }) {
  const nameOf = (key: string) => (run?.definition ?? definition).stages.find((stage) => stage.key === key)?.name || key;
  const checks = run ? checkFmsTestExpectations(run, events) : [];
  const coverage = fmsTestCoverage(definition, run && !runs.some((item) => item.id === run.id && item.lastSeq === run.lastSeq) ? [...runs.filter((item) => item.id !== run.id), run] : runs);
  const count = (test: (status: string) => boolean) => run?.visits.filter((visit) => test(visit.status)).length ?? 0;
  const failures = events.filter((event) => event.type === "stage_failed"); const covered = events.filter((event) => event.type === "assignment_resolved" && event.detail.covered);
  const effects = [...new Set(events.filter((event) => event.type === "effect_simulated").map((event) => FMS_TEST_EFFECTS[String(event.detail.effect)] ?? "Would change live data"))];
  return <div className="space-y-5 text-sm">
    {run ? <section className="space-y-3"><h3 className="text-base font-extrabold tracking-[-0.02em] text-white">{describeFmsTestResult(run, events)}</h3>
      {run.status === "completed" && !events.some((event) => event.detail.notStarted) ? <p className="text-soft-grey">This path behaved as shown with this input. Other routes, live data and outside services are not proven by it.</p> : null}
      <dl className="grid grid-cols-3 gap-2 text-center">{[["Reached", run.reached?.length ?? 0], ["Completed", count((status) => status === "completed")], ["Waiting", count((status) => ["pending", "in_progress", "in_review", "overdue"].includes(status))], ["Skipped", count((status) => status === "skipped")], ["Stopped", count((status) => status === "blocked")], ["Refused", failures.length]].map(([label, value]) => <div className="rounded-xl border border-gold/15 p-2" key={label}><dd className="text-lg font-extrabold tabular-nums text-white">{value}</dd><dt className="text-xs text-soft-grey">{label}</dt></div>)}</dl>
      {run.publishCheck && !run.publishCheck.ok ? <Notice tone="danger">Not ready to publish: {run.publishCheck.message}</Notice> : null}
      {failures.length ? <div><h4 className="label">To correct</h4><ul className="space-y-1 text-danger">{failures.map((event) => <li key={event.seq}>{event.stageKey ? `${nameOf(event.stageKey)}: ` : ""}{String(event.detail.message)}</li>)}</ul></div> : null}
      {covered.length ? <p className="text-warning">{covered.length} assignment{covered.length === 1 ? " was" : "s were"} given to cover, because the chosen employee is away.</p> : null}
      {checks.length ? <div><h4 className="label">{run.scenario?.name ?? "Expected results"}</h4><ul className="space-y-2">{checks.map((check, index) => <li className="rounded-xl border border-gold/15 p-3" key={index}><p className="flex justify-between gap-2 text-white"><span>{describeExpectation(check.expectation, nameOf, data)}</span><b className={VERDICT_TONE[check.verdict]}>{VERDICT[check.verdict]}</b></p>{check.verdict === "passed" ? null : <p className="text-xs text-soft-grey">{check.expectation.kind === "assignee" || check.expectation.kind === "route" ? check.actual.split(", ").map(nameOf).join(", ") : check.actual}</p>}</li>)}</ul></div> : null}
      {effects.length ? <div><h4 className="label">Simulated, not executed</h4><ul className="list-disc space-y-1 pl-5 text-champagne">{effects.map((effect) => <li key={effect}>{effect}</li>)}</ul></div> : null}
    </section> : null}
    <section className="space-y-2"><h3 className="text-base font-extrabold tracking-[-0.02em] text-white">Coverage</h3>
      <p className="text-champagne">{coverage.stages.tested.length} of {definition.stages.length} steps and {coverage.routes.tested.length} of {coverage.routes.tested.length + coverage.routes.untested.length} routes, across {coverage.runs} test{coverage.runs === 1 ? "" : "s"} of this version</p>
      {coverage.stages.untested.length ? <div><h4 className="label">Steps not reached</h4><p className="text-champagne">{coverage.stages.untested.map(nameOf).join(", ")}</p></div> : null}
      {coverage.routes.untested.length ? <div><h4 className="label">Routes not tested</h4><ul className="space-y-1 text-champagne">{coverage.routes.untested.map((route, index) => <li key={index}>{nameOf(route.from)} → {nameOf(route.to)}</li>)}</ul></div> : null}
    </section>
  </div>;
}

const KINDS = [["reached", "Step is reached"], ["not_reached", "Step is not reached"], ["route", "Step continues to"], ["assignee", "Step goes to employee"], ["answer", "Answer is"], ["due", "Step is due on"], ["outcome", "Workflow ends as"], ["no_effect", "Live effect does not happen"]] as const;
/** Expected results of a scenario. */
export function ExpectationEditor({ value, onChange, definition, data }: { value: readonly FmsTestExpectation[]; onChange: (next: readonly FmsTestExpectation[]) => void; definition: FmsFlowDefinition; data: FmsData }) {
  const [kind, setKind] = useState<FmsTestExpectation["kind"]>("reached"); const [stageKey, setStageKey] = useState(definition.stages[0]?.key ?? ""); const [detail, setDetail] = useState(""); const [extra, setExtra] = useState("");
  const nameOf = (key: string) => definition.stages.find((stage) => stage.key === key)?.name || key;
  const stage = definition.stages.find((item) => item.key === stageKey); const fields = stage?.formTemplateId ? data.formFields[stage.formTemplateId] ?? [] : [];
  const choose = (label: string, options: readonly (readonly [string, string])[], current: string, set: (next: string) => void) => <Field label={label}><select className="field" onChange={(event) => set(event.target.value)} value={current}><option value="">Choose</option>{options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></Field>;
  const made: FmsTestExpectation | null = kind === "outcome" ? detail ? { kind, outcome: detail } : null : kind === "no_effect" ? detail ? { kind, effect: detail } : null : !stageKey ? null : kind === "reached" || kind === "not_reached" ? { kind, stageKey }
    : !detail ? null : kind === "route" ? { kind, stageKey, targetKey: detail } : kind === "assignee" ? { kind, stageKey, userId: detail } : kind === "due" ? { kind, stageKey, date: detail } : extra ? { kind, stageKey, fieldKey: detail, value: extra } : null;
  return <fieldset className="space-y-2"><legend className="label">Expected results</legend>
    {value.map((item, index) => <p className="flex items-center justify-between gap-2 rounded-lg border border-gold/15 px-3 py-1 text-sm text-white" key={index}>{describeExpectation(item, nameOf, data)}<button aria-label={`Remove: ${describeExpectation(item, nameOf, data)}`} className="grid size-9 place-items-center text-soft-grey hover:text-danger" onClick={() => onChange(value.filter((_, at) => at !== index))} type="button"><Trash2 className="size-4" /></button></p>)}
    <div className="grid gap-2 sm:grid-cols-2">
      <Field label="Check"><select className="field" onChange={(event) => { setKind(event.target.value as FmsTestExpectation["kind"]); setDetail(""); setExtra(""); }} value={kind}>{KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
      {kind === "outcome" || kind === "no_effect" ? null : choose("Step", definition.stages.map((item) => [item.key, item.name]), stageKey, (next) => { setStageKey(next); setDetail(""); })}
      {kind === "route" ? choose("Next step", definition.stages.map((item) => [item.key, item.name]), detail, setDetail) : kind === "assignee" ? choose("Employee", data.users.map((user) => [user.id, user.employee_name]), detail, setDetail) : kind === "answer" ? <>{choose("Question", fields.map((field) => [field.key, field.label]), detail, setDetail)}<Field label="Answer"><input className="field" onChange={(event) => setExtra(event.target.value)} value={extra} /></Field></>
        : kind === "due" ? <Field label="Date"><input className="field" onChange={(event) => setDetail(event.target.value)} type="date" value={detail} /></Field> : kind === "outcome" ? choose("Outcome", FMS_TERMINAL_OUTCOMES.map((item) => [item, fmsTerminalOutcomeLabel(item)]), detail, setDetail) : kind === "no_effect" ? choose("Effect", Object.entries(FMS_TEST_EFFECTS).map(([id, label]) => [id, label.replace("Would ", "")]), detail, setDetail) : null}
    </div>
    <Button disabled={!made} onClick={() => { if (made) { onChange([...value, made]); setDetail(""); setExtra(""); } }} variant="secondary">Add check</Button>
  </fieldset>;
}
