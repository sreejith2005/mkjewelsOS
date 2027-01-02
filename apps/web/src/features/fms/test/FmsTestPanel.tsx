import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { describeFmsTestEvent, describeFmsTestResult, fmsTestOpenVisits, fmsTestPreparedInput, fmsTestScriptFromRun, isFmsTestLive, type FmsFlowDefinition, type FmsTestExpectation, type FmsTestRunSummary, type FmsTestScript, type FmsTestStepInput } from "@jewelos/core";
import { deleteFmsTestScenario, loadFmsTestForms, loadFmsTestRuns, loadFmsTestScenarios, saveFmsTestScenario, type FmsTestForms, type FmsTestScenario } from "@jewelos/data/fms/testRuns";
import { Clock, FlaskConical, History, LocateFixed, Pause, Play, RotateCcw, Save, Square, Trash2, X } from "@/components/icons";
import { Button, Field, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { FmsData } from "../api";
import { FmsTestDetails, testTime } from "./FmsTestDetails";
import { ExpectationEditor, FmsTestResults } from "./FmsTestResults";
import { FmsTestStart, FmsTestStep, PersonSelect } from "./FmsTestStep";
import type { FmsTestController } from "./useFmsTestRun";

type Tab = "step" | "timeline" | "results" | "tests";
const TAB_LABELS: readonly (readonly [Tab, string])[] = [["step", "Step"], ["timeline", "Timeline"], ["results", "Results"], ["tests", "Tests"]];
const STATUS_TONE = { ready: "bg-tint-gold text-tint-gold-ink", waiting: "bg-tint-gold text-tint-gold-ink", on_hold: "bg-tint-gold text-tint-gold-ink", completed: "bg-tint-green text-tint-green-ink", failed: "bg-tint-rose text-tint-rose-ink", cancelled: "bg-tint-slate text-tint-slate-ink" } as const;
const words = (error: unknown) => error instanceof Error ? error.message : "Could not load";

export type FmsTestPanelProps = Readonly<{
  test: FmsTestController; definition: FmsFlowDefinition; flowId: string | null; data: FmsData; selectedKey: string | null; following: boolean;
  onSelect: (key: string | null) => void; onFollow: () => void; onEdit: (key: string) => void; onClose: () => void; phone: boolean;
}>;

export default function FmsTestPanel({ test, definition, flowId, data, selectedKey, following, onSelect, onFollow, onEdit, onClose, phone }: FmsTestPanelProps) {
  const { run } = test;
  const shownDefinition = run?.definition ?? definition;
  const [tab, setTab] = useState<Tab>("step"); const [starterId, setStarterId] = useState("");
  const [forms, setForms] = useState<FmsTestForms | null>(null); const [formsError, setFormsError] = useState<string | null>(null);
  const [runs, setRuns] = useState<readonly FmsTestRunSummary[]>([]); const [scenarios, setScenarios] = useState<readonly FmsTestScenario[]>([]); const [listError, setListError] = useState<string | null>(null);
  const [scenario, setScenario] = useState<FmsTestScenario | null>(null); const [preparing, setPreparing] = useState(false);
  const live = isFmsTestLive(run) && run?.mine !== false; const busy = !!test.working;
  const formKey = shownDefinition.stages.map((stage) => stage.formTemplateId ?? "").join("|");

  useEffect(() => {
    let active = true; setForms(null); setFormsError(null);
    void loadFmsTestForms(shownDefinition).then((value) => { if (active) setForms(value); }).catch((error: unknown) => { if (active) setFormsError(words(error)); });
    return () => { active = false; };
    // Reload only when a linked form version changes, not on every edit.
  }, [formKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const refreshLists = useCallback(async () => {
    try { const [nextRuns, nextScenarios] = await Promise.all([loadFmsTestRuns(flowId), flowId ? loadFmsTestScenarios(flowId) : Promise.resolve([])]); setRuns(nextRuns); setScenarios(nextScenarios); setListError(null); } catch (error) { setListError(words(error)); }
  }, [flowId]);
  const settled = run && !isFmsTestLive(run) ? run.id : "";
  useEffect(() => { void refreshLists(); }, [refreshLists, settled]);

  const nameOf = (key: string) => shownDefinition.stages.find((stage) => stage.key === key)?.name || key;
  const open = run ? fmsTestOpenVisits(run) : [];
  const selected = shownDefinition.stages.find((stage) => stage.key === selectedKey) ?? null;
  const waitingHere = selected ? open.filter((visit) => visit.stageKey === selected.key).at(-1) ?? null : null;
  const first = shownDefinition.stages[0];
  const unfinished = !run ? runs.find((item) => isFmsTestLive(item)) : undefined;

  // When a step opens, its form comes forward, unless the person is reading another step of a parallel path.
  const seenOpen = useRef("");
  const openKey = run ? run.status === "ready" ? `${run.id}:start` : open.map((visit) => visit.id).join() : "";
  useEffect(() => {
    if (!openKey || openKey === seenOpen.current || test.recorded) return;
    seenOpen.current = openKey;
    if (run?.status === "ready") { if (first) onSelect(first.key); } else if (!open.some((visit) => visit.stageKey === selectedKey)) onSelect(open[0]?.stageKey ?? null);
    setTab("step"); setPreparing(false);
  }, [openKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (settled && !test.recorded) setTab("results"); }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps

  const script: FmsTestScript = run && !live ? fmsTestScriptFromRun(run) : test.script;
  const prepared = !!test.script.start || Object.keys(test.script.steps).length > 0;
  const common = { starterId: starterId || scenario?.inputs.starterId || undefined, ...(scenario ? { scenario } : {}) };
  const interactive = () => { void test.begin({ ...common, plan: { auto: false }, script: scenario?.inputs ?? (prepared ? test.script : undefined) }); };
  const automatic = () => { void test.begin({ ...common, plan: { auto: true }, script: scenario?.inputs ?? test.script }); };
  const again = () => { if (run) void test.begin({ plan: { auto: true }, script: fmsTestScriptFromRun(run), replayOf: run.id, ...(run.scenario?.id ? { scenario: scenarios.find((item) => item.id === run.scenario?.id) } : {}) }); };
  const reach = (key: string, through: boolean) => {
    const plan = { auto: true, until: key, through };
    if (live && !run?.reached?.includes(key)) void test.proceed(plan);
    else void test.begin({ ...common, plan, script: scenario?.inputs ?? script, ...(run ? { replayOf: run.id } : {}) });
  };
  const keep = async (input: FmsTestStepInput): Promise<boolean> => {
    if (!selected) return false;
    test.setScript((current) => selected.key === definition.stages[0]?.key && (definition.startMode ?? "form") === "form" ? { ...current, start: input } : { ...current, steps: { ...current.steps, [selected.key]: [...(current.steps[selected.key] ?? []), input] } });
    setScenario(null); setPreparing(false); return true;
  };

  const control = "min-h-10 shrink-0 px-3";
  return <div className="flex h-full min-h-0 flex-col">
    <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-gold/15 px-4 py-2.5">
      <FlaskConical aria-hidden className="size-4 text-gold-secondary" /><h3 className="mr-auto text-base font-extrabold tracking-[-0.02em] text-white">Test workflow</h3>
      {run ? <span aria-live="polite" className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", STATUS_TONE[run.status])}>{busy ? "Working…" : describeFmsTestResult(run, test.events)}</span> : null}
      <Button aria-label="Close test" className="shrink-0 px-2" onClick={onClose} variant="ghost"><X className="size-5" /></Button>
    </header>
    <div aria-label="Test controls" className="no-scrollbar flex shrink-0 items-center gap-2 overflow-x-auto border-b border-gold/15 px-4 py-2" role="toolbar">
      {!run ? <><Button className={control} disabled={busy || !definition.stages.length} onClick={interactive}><Play className="size-4" />Start test</Button>{prepared || scenario ? <Button className={control} disabled={busy} onClick={automatic} variant="secondary">Run with prepared input</Button> : null}</>
        : live ? <>
          <Button className={control} onClick={() => void test.stop()} variant="danger"><Square className="size-4" />Stop</Button>
          {run.status === "waiting" && prepared ? busy ? <Button className={control} onClick={test.pauseAuto} variant="secondary"><Pause className="size-4" />Pause</Button> : <Button className={control} onClick={() => void test.proceed({ auto: true })} variant="secondary"><Play className="size-4" />Continue</Button> : null}
          {run.status === "waiting" ? <Button className={control} disabled={busy} onClick={() => void test.act({ kind: "hold", reason: "Test hold" })} variant="ghost">Hold</Button> : run.status === "on_hold" ? <Button className={control} disabled={busy} onClick={() => void test.act({ kind: "resume" })} variant="secondary">Resume</Button> : null}
        </> : <>
          <Button className={control} disabled={busy} onClick={again}><RotateCcw className="size-4" />Run again</Button>
          <Button className={control} disabled={busy} onClick={() => { test.reset(); setScenario(null); setTab("step"); onSelect(null); }} variant="secondary">New test</Button>
          <Button className={control} onClick={test.replay} variant="ghost">Replay</Button>
        </>}
      {run && !following ? <Button aria-label="Follow the test on the canvas" className={control} onClick={onFollow} variant="ghost"><LocateFixed className="size-4" />Follow</Button> : null}
    </div>
    {run && live && run.status !== "ready" ? <div className="no-scrollbar flex shrink-0 items-center gap-2 overflow-x-auto border-b border-gold/15 px-4 py-1.5 text-xs text-champagne"><Clock aria-hidden className="size-4 shrink-0" /><span className="shrink-0">Test clock {testTime(run.clock)}</span>
      {([["+1 hour", 60], ["+1 day", 1440]] as const).map(([label, minutes]) => <button className="min-h-9 shrink-0 rounded-lg border border-gold/25 px-2.5 font-semibold hover:border-gold disabled:opacity-50" disabled={busy} key={label} onClick={() => void test.act({ kind: "clock", minutes })} type="button">{label}</button>)}
      {(waitingHere ?? open[0])?.dueAt && !(waitingHere ?? open[0])?.overdue ? <><button className="min-h-9 shrink-0 rounded-lg border border-gold/25 px-2.5 font-semibold hover:border-gold disabled:opacity-50" disabled={busy} onClick={() => void test.act({ kind: "clock", to: (waitingHere ?? open[0])!.dueAt! })} type="button">To due time</button>
        <button className="min-h-9 shrink-0 rounded-lg border border-gold/25 px-2.5 font-semibold hover:border-gold disabled:opacity-50" disabled={busy} onClick={() => void test.act({ kind: "clock", to: new Date(new Date((waitingHere ?? open[0])!.dueAt!).getTime() + 86400000).toISOString() })} type="button">1 day late</button></> : null}
    </div> : null}
    <nav className="flex shrink-0 border-b border-gold/15 px-2" role="tablist">{TAB_LABELS.map(([id, label]) => <button aria-selected={tab === id} className={cn("min-h-11 flex-1 border-b-2 px-2 text-sm font-semibold", tab === id ? "border-gold text-gold-secondary" : "border-transparent text-soft-grey")} key={id} onClick={() => setTab(id)} role="tab" type="button">{label}</button>)}</nav>
    <div className={cn("space-y-4 px-4 py-4", !phone && "min-h-0 flex-1 overflow-y-auto overscroll-contain")} role="tabpanel">
      {test.outdated ? <Notice>This result belongs to an earlier version of the workflow. The canvas shows that version.</Notice> : null}
      {test.recorded ? <p className="flex items-center gap-2 text-xs font-semibold text-soft-grey"><History aria-hidden className="size-4" />Recorded test · {testTime(run?.startedAt)}{run?.testedBy ? ` · ${run.testedBy.name}` : ""}</p> : null}
      {test.error ? <Notice tone="danger"><p>{test.error}</p>{test.retry ? <Button className="mt-2" onClick={() => void test.sendRetry()} variant="secondary">Try again</Button> : null}</Notice> : null}
      {test.dropped.length ? <Notice>Changed since the input was given, so it is asked again: {test.dropped.map(nameOf).join(", ")}</Notice> : null}
      {test.note && live && !test.error ? <p className="text-sm font-semibold text-gold-secondary" role="status">{test.note}</p> : null}
      {test.handover ? <Handoff data={data} key={JSON.stringify(test.handover.choices)} onCancel={test.cancelHandover} onConfirm={(choices) => void test.sendHandover(choices)} test={test} /> : null}
      {formsError ? <Notice tone="danger">{formsError}</Notice> : null}

      {tab === "step" && !test.handover ? <>
        {!run ? <>
          {unfinished ? <div className="flex items-center justify-between gap-2 rounded-xl border border-gold/30 p-3 text-sm text-white"><span>A test from {testTime(unfinished.startedAt)} is still open</span><Button onClick={() => void test.open(unfinished.id)} variant="secondary">Continue</Button></div> : null}
          <PersonSelect data={data} empty="Me" label={(definition.startMode ?? "form") === "form" ? "Who starts the workflow" : "Test person"} onChange={setStarterId} value={starterId} />
          {scenarios.length ? <Field label="Scenario"><select className="field" onChange={(event) => setScenario(scenarios.find((item) => item.id === event.target.value) ?? null)} value={scenario?.id ?? ""}><option value="">{prepared ? "Input prepared here" : "Enter input as I go"}</option>{scenarios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field> : null}
        </> : null}
        {selected ? <section className="space-y-3">
          <div className="flex items-start justify-between gap-2"><h4 className="min-w-0 break-words text-lg font-extrabold tracking-[-0.02em] text-white">{selected.name}</h4>{test.outdated ? null : <Button className="shrink-0" onClick={() => onEdit(selected.key)} variant="ghost">Edit step</Button>}</div>
          {test.recorded && run && isFmsTestLive(run) ? null : <div className="flex flex-wrap gap-2">
            <Button className="min-h-10" disabled={busy} onClick={() => reach(selected.key, true)} variant="secondary">Test this step</Button>
            <Button className="min-h-10" disabled={busy} onClick={() => reach(selected.key, false)} variant="secondary">Run until here</Button>
            <Button aria-pressed={test.pauses.has(selected.key)} className="min-h-10" onClick={() => test.togglePause(selected.key)} variant={test.pauses.has(selected.key) ? "primary" : "ghost"}><Pause className="size-4" />Pause here</Button>
          </div>}
          {run?.status === "ready" && live && selected.key === first?.key ? <FmsTestStart busy={busy} data={data} definition={shownDefinition} forms={forms} initial={test.script.start} key={run.id} onStart={async (input) => !!await test.act({ ...input, kind: "start" }, first.key)} />
            : live && waitingHere && run?.status === "waiting" ? <FmsTestStep busy={busy} data={data} forms={forms} initial={fmsTestPreparedInput(test.script, waitingHere, run.inputs)} key={`${waitingHere.id}:${waitingHere.formSaved}:${waitingHere.doers?.map((doer) => doer.status).join()}`} onSubmit={async (input) => !!await test.submit(waitingHere, input)} stage={selected} visit={waitingHere} /> : null}
          {live && waitingHere ? <ManagedActions busy={busy} data={data} definition={shownDefinition} stage={selected} test={test} visitId={waitingHere.id} people={waitingHere.people} /> : null}
          {run && run.status !== "ready" ? <FmsTestDetails data={data} events={test.events} forms={forms} key={selected.key} run={run} stage={selected} /> : null}
          {!run && ["form", "task", "approval"].includes(selected.type) ? <Prepared definition={definition} script={test.script} stageKey={selected.key} onClear={() => test.setScript((current) => selected.key === definition.stages[0]?.key ? { ...current, start: undefined } : { ...current, steps: Object.fromEntries(Object.entries(current.steps).filter(([key]) => key !== selected.key)) })} /> : null}
          {!run && ["form", "task", "approval"].includes(selected.type) ? preparing ? selected.key === definition.stages[0]?.key ? <FmsTestStart busy={false} data={data} definition={definition} forms={forms} onStart={keep} preparing /> : <FmsTestStep busy={false} data={data} forms={forms} key={`${selected.key}:${test.script.steps[selected.key]?.length ?? 0}`} onSubmit={keep} preparing stage={selected} visit={null} /> : <Button onClick={() => setPreparing(true)} variant="ghost">Prepare input{test.script.steps[selected.key]?.length ? " for the next visit" : ""}</Button> : null}
        </section> : run ? <p className="text-sm text-soft-grey">Choose a step on the canvas to inspect it.</p> : null}
      </> : null}

      {tab === "timeline" ? test.visible.length ? <ol aria-label="Test timeline" className="space-y-1">{test.visible.map((event) => <li key={event.seq}><button className={cn("grid w-full grid-cols-[4.5rem_1fr] gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-gold/10", event.type === "stage_failed" || event.type === "run_failed" ? "text-danger" : "text-champagne")} onClick={() => { if (event.stageKey) { onSelect(event.stageKey); setTab("step"); } }} type="button">
        <time className="text-xs tabular-nums text-soft-grey" dateTime={event.at}>{run?.clockMoved ? testTime(event.at) : new Date(event.at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}</time><span className="min-w-0 break-words">{event.stageKey ? <b className="text-white">{nameOf(event.stageKey)} </b> : null}{describeFmsTestEvent(event, nameOf)}</span></button></li>)}</ol> : <p className="text-sm text-soft-grey">No test yet</p> : null}
      {tab === "results" ? <FmsTestResults data={data} definition={definition} events={test.events} run={run} runs={runs} /> : null}
      {tab === "tests" ? <>
        {listError ? <Notice tone="danger">{listError}</Notice> : null}
        <Scenarios data={data} definition={definition} flowId={flowId} onChanged={refreshLists} onRun={(item) => { setScenario(item); void test.begin({ plan: { auto: true }, script: item.inputs, scenario: item }); }} scenarios={scenarios} script={script} usable={!!script.start || Object.keys(script.steps).length > 0} />
        <section className="space-y-2"><h4 className="text-base font-extrabold tracking-[-0.02em] text-white">Test history</h4>{runs.length ? <ul className="space-y-2">{runs.map((item) => <li key={item.id}><button aria-current={item.id === run?.id || undefined} className="w-full rounded-xl border border-gold/15 p-3 text-left hover:border-gold aria-[current]:border-gold" onClick={() => { void test.open(item.id); setTab("results"); }} type="button"><span className="flex justify-between gap-2 text-sm font-semibold text-white"><span>{item.scenario?.name ?? item.title ?? "Test"}</span><span className={cn("rounded-full px-2 py-0.5 text-xs", STATUS_TONE[item.status])}>{describeFmsTestResult(item)}</span></span><span className="text-xs text-soft-grey">{testTime(item.startedAt)}{item.testedBy ? ` · ${item.testedBy.name}` : ""}{item.lifecycle === "published" ? " · published version" : " · draft"}</span></button></li>)}</ul> : <p className="text-sm text-soft-grey">No tests yet</p>}</section>
      </> : null}
    </div>
  </div>;
}

/** Nobody is assigned to the next step yet: the tester chooses, as the employee would. */
function Handoff({ test, data, onConfirm, onCancel }: { test: FmsTestController; data: FmsData; onConfirm: (choices: Readonly<Record<string, string>>) => void; onCancel: () => void }) {
  const choices = test.handover?.choices ?? []; const needed = choices.filter((choice) => choice.issue);
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>({});
  return <section aria-label="Next employee" className="space-y-3 rounded-xl border border-warning/50 p-3"><h4 className="font-semibold text-white">Who does the next step?</h4>
    {choices.map((choice) => <div key={choice.stageKey}>{choice.issue ? <p className="text-xs text-warning">{choice.issue}</p> : null}{choice.allowHandoff ? <PersonSelect data={data} empty={choice.issue ? "Choose an employee" : choice.employeeName ?? "As configured"} label={choice.stageName} onChange={(id) => setPicked((current) => ({ ...current, [choice.stageKey]: id }))} value={picked[choice.stageKey] ?? ""} /> : <p className="text-sm text-champagne">{choice.stageName}: {choice.employeeName ?? "nobody can be resolved. Correct its assignment."}</p>}</div>)}
    <div className="flex gap-2"><Button disabled={needed.some((choice) => !picked[choice.stageKey])} onClick={() => onConfirm(picked)}>Continue</Button><Button onClick={onCancel} variant="ghost">Cancel</Button></div>
  </section>;
}

function ManagedActions({ test, stage, definition, data, visitId, people, busy }: { test: FmsTestController; stage: FmsFlowDefinition["stages"][number]; definition: FmsFlowDefinition; data: FmsData; visitId: string; people: readonly Readonly<{ id: string; name: string }>[]; busy: boolean }) {
  const [to, setTo] = useState(""); const [back, setBack] = useState("");
  const earlier = definition.stages.filter((item) => item.order < stage.order && ["form", "task", "approval"].includes(item.type));
  return <details className="rounded-xl border border-gold/15 px-3"><summary className="min-h-11 cursor-pointer content-center text-sm font-medium text-soft-grey">More actions</summary><div className="space-y-3 pb-3">
    {people[0] ? <div className="space-y-2"><PersonSelect data={data} empty="Choose an employee" label="Reassign to" onChange={setTo} value={to} /><Button disabled={busy || !to} onClick={() => void test.act({ kind: "reassign", visitId, fromId: people[0]!.id, toId: to }, stage.key)} variant="secondary">Reassign</Button></div> : null}
    {stage.canEscalate ? <Button disabled={busy} onClick={() => void test.act({ kind: "escalate", visitId, actorId: people[0]?.id }, stage.key)} variant="secondary">Escalate</Button> : null}
    {stage.canMoveBackward && earlier.length ? <div className="space-y-2"><Field label="Move back to"><select className="field" onChange={(event) => setBack(event.target.value)} value={back}><option value="">Choose a step</option>{earlier.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}</select></Field><Button disabled={busy || !back} onClick={() => void test.act({ kind: "move_back", visitId, targetKey: back }, stage.key)} variant="secondary">Move back</Button></div> : null}
  </div></details>;
}

function Prepared({ definition, script, stageKey, onClear }: { definition: FmsFlowDefinition; script: FmsTestScript; stageKey: string; onClear: () => void }) {
  const count = stageKey === definition.stages[0]?.key ? script.start ? 1 : 0 : script.steps[stageKey]?.filter(Boolean).length ?? 0;
  return count ? <p className="flex items-center justify-between gap-2 rounded-lg border border-success/40 px-3 py-1 text-sm text-white">Input prepared{count > 1 ? ` for ${count} visits` : ""}<button aria-label="Remove prepared input" className="grid size-9 place-items-center text-soft-grey hover:text-danger" onClick={onClear} type="button"><Trash2 className="size-4" /></button></p> : null;
}

function Scenarios({ scenarios, script, usable, flowId, definition, data, onRun, onChanged }: { scenarios: readonly FmsTestScenario[]; script: FmsTestScript; usable: boolean; flowId: string | null; definition: FmsFlowDefinition; data: FmsData; onRun: (scenario: FmsTestScenario) => void; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState<Readonly<{ id?: string | undefined; name: string; inputs: FmsTestScript; expectations: readonly FmsTestExpectation[] }> | null>(null);
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const change = async (work: () => Promise<unknown>) => { setBusy(true); setError(null); try { await work(); setEditing(null); await onChanged(); } catch (caught) { setError(words(caught)); } finally { setBusy(false); } };
  const names = useMemo(() => new Set(scenarios.map((item) => item.name.trim().toLowerCase())), [scenarios]);
  const taken = !!editing && !editing.id && names.has(editing.name.trim().toLowerCase());
  return <section className="space-y-2"><div className="flex items-center justify-between gap-2"><h4 className="text-base font-extrabold tracking-[-0.02em] text-white">Scenarios</h4>{!editing && flowId && usable ? <Button onClick={() => setEditing({ name: "", inputs: script, expectations: [] })} variant="secondary"><Save className="size-4" />Save this input</Button> : null}</div>
    {error ? <Notice tone="danger">{error}</Notice> : null}
    {!flowId ? <p className="text-sm text-soft-grey">Save the draft to keep scenarios with it.</p> : null}
    {editing ? <div className="space-y-3 rounded-xl border border-gold/30 p-3"><Field label="Scenario name *"><input className="field" maxLength={120} onChange={(event) => setEditing({ ...editing, name: event.target.value })} placeholder="Interested customer" value={editing.name} /></Field>{taken ? <p className="text-xs text-danger">A scenario with this name already exists</p> : null}
      <ExpectationEditor data={data} definition={definition} onChange={(expectations) => setEditing({ ...editing, expectations })} value={editing.expectations} />
      <div className="flex gap-2"><Button disabled={busy || taken || !editing.name.trim() || !flowId} onClick={() => void change(() => saveFmsTestScenario(flowId!, editing))}>Save scenario</Button><Button onClick={() => setEditing(null)} variant="ghost">Cancel</Button></div></div> : null}
    {scenarios.length ? <ul className="space-y-2">{scenarios.map((item) => <li className="flex items-center gap-1 rounded-xl border border-gold/15 py-1 pl-3 pr-1" key={item.id}><span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{item.name}<span className="ml-2 font-normal text-soft-grey">{item.expectations.length ? `${item.expectations.length} check${item.expectations.length === 1 ? "" : "s"}` : ""}</span></span>
      <Button className="min-h-10 px-3" disabled={busy} onClick={() => onRun(item)} variant="secondary"><Play className="size-4" />Run</Button><Button className="min-h-10 px-3" onClick={() => setEditing(item)} variant="ghost">Edit</Button>
      <button aria-label={`Delete scenario ${item.name}`} className="grid size-10 place-items-center text-soft-grey hover:text-danger" disabled={busy} onClick={() => { if (flowId && window.confirm(`Delete the scenario "${item.name}"?`)) void change(() => deleteFmsTestScenario(flowId, item.id)); }} type="button"><Trash2 className="size-4" /></button></li>)}</ul> : null}
  </section>;
}
