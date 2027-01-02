import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmsTestNodes, fmsTestOpenVisits, fmsTestPreparedInput, fmsTestRoutes, fmsTestFingerprint, fmsTestScriptFromRun, isFmsTestLive, mergeFmsTestEvents, reusableFmsTestScript, type FmsFlowDefinition, type FmsTestEvent, type FmsTestRun, type FmsTestScript, type FmsTestStepInput, type FmsTestVisit } from "@jewelos/core";
import { advanceFmsTestRun, createFmsTestRun, isStaleFmsTest, loadFmsTestRun, newFmsTestKey, FmsTestError, type FmsTestAction, type FmsTestChoice, type FmsTestScenario, type FmsTestSnapshot } from "@jewelos/data/fms/testRuns";

/** How far a test runs by itself. `through`: also do the chosen step, then stop. */
export type FmsTestPlan = Readonly<{ auto: boolean; until?: string | undefined; through?: boolean | undefined }>;
type Attempt = Readonly<{ runId: string; action: FmsTestAction; key: string; seq: number; stageKey: string | null }>;
type Handover = Readonly<{ action: FmsTestAction; choices: readonly FmsTestChoice[] }>;
const EMPTY: FmsTestScript = { steps: {} };
const REVEAL_MS = 70;
const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const words = (error: unknown) => error instanceof Error ? error.message : "The test could not continue";

/**
 * One workflow test at a time. The server decides every result; this hook sends input, one step per request, and keeps
 * what came back. Each request names the last event it saw, and a lost reply is asked for again under the same key.
 */
export function useFmsTestRun(definition: FmsFlowDefinition, flowId: string | null) {
  const [run, setRun] = useState<FmsTestRun | null>(null);
  const [events, setEvents] = useState<readonly FmsTestEvent[]>([]);
  const [script, setScript] = useState<FmsTestScript>(EMPTY);
  const [dropped, setDropped] = useState<readonly string[]>([]);
  const [working, setWorking] = useState<Readonly<{ stageKey: string | null }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState<Attempt | null>(null);
  const [handover, setHandover] = useState<Handover | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pauses, setPauses] = useState<ReadonlySet<string>>(new Set());
  const [recorded, setRecorded] = useState(false);
  const [shown, setShown] = useState(0);
  /** A reply for a test that is no longer on screen is ignored: two tests never mix. */
  const session = useRef(0);
  const stopAuto = useRef(false);
  const pausesRef = useRef(pauses); pausesRef.current = pauses;
  const current = useRef<FmsTestSnapshot | null>(null);

  // Events are revealed in order, quickly, so a person can follow several automatic steps. What they say is already decided.
  useEffect(() => {
    if (shown >= events.length) return;
    if (reducedMotion()) { setShown(events.length); return; }
    const timer = window.setTimeout(() => setShown((count) => Math.min(events.length, count + Math.max(1, Math.ceil((events.length - count) / 10)))), REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [events.length, shown]);
  useEffect(() => () => { session.current += 1; }, []);
  const visible = useMemo(() => events.slice(0, shown), [events, shown]);

  const apply = useCallback((snapshot: FmsTestSnapshot, replace = false) => {
    const merged = replace ? mergeFmsTestEvents([], snapshot.events) : mergeFmsTestEvents(current.current?.events ?? [], snapshot.events);
    current.current = { run: snapshot.run, events: merged };
    setRun(snapshot.run); setEvents(merged); if (replace) setShown(0);
    return current.current;
  }, []);

  /** Sends one action. Returns null when the test must stop here: refused, unanswered, or replaced on screen. */
  const send = useCallback(async (attempt: Attempt): Promise<FmsTestSnapshot | null> => {
    const mine = session.current;
    setWorking({ stageKey: attempt.stageKey }); setError(null); setRetry(null); setHandover(null);
    try {
      const reply = await advanceFmsTestRun(attempt.runId, attempt.action, attempt.key, attempt.seq);
      if (mine !== session.current) return null;
      const snapshot = apply(reply);
      if (reply.result.choices) { setHandover({ action: attempt.action, choices: reply.result.choices }); return null; }
      if (reply.result.error) { setError(reply.result.error); return null; }
      setNote(reply.result.requirements?.length ? `Saved. Still needed: ${reply.result.requirements.join(". ")}` : null);
      return snapshot;
    } catch (caught) {
      if (mine !== session.current) return null;
      if (isStaleFmsTest(caught)) { try { const fresh = await loadFmsTestRun(attempt.runId, current.current?.run.lastSeq ?? 0); if (mine === session.current) apply(fresh); } catch { /* the message below says what to do */ } }
      // The server answered and refused: sending the same thing again would not help. Otherwise the reply was lost.
      else if (!(caught instanceof FmsTestError && caught.code)) setRetry(attempt);
      if (mine === session.current) setError(caught instanceof FmsTestError && caught.code ? caught.message : "No answer from the server. The test is kept; try again.");
      return null;
    } finally { if (mine === session.current) setWorking(null); }
  }, [apply]);

  const attemptFor = (snapshot: FmsTestSnapshot, action: FmsTestAction, stageKey: string | null): Attempt => ({ runId: snapshot.run.id, action, key: newFmsTestKey(), seq: snapshot.run.lastSeq, stageKey });

  /** One step's input: the clock and stand-in evidence it was given with, then the step itself. */
  const give = useCallback(async (snapshot: FmsTestSnapshot, visit: FmsTestVisit, input: FmsTestStepInput, reused: boolean): Promise<FmsTestSnapshot | null> => {
    const { clockMinutes, evidence, more: _more, ...rest } = input;
    const doer = visit.doers?.find((person) => person.status !== "completed")?.id ?? visit.people[0]?.id;
    const actorId = rest.actorId ?? doer;
    let next: FmsTestSnapshot | null = snapshot;
    if (clockMinutes) next = await send(attemptFor(next, { kind: "clock", minutes: clockMinutes }, visit.stageKey));
    if (next && evidence && !visit.evidence) next = await send(attemptFor(next, { kind: "evidence", visitId: visit.id, ...(actorId ? { actorId } : {}) }, visit.stageKey));
    return next ? send(attemptFor(next, { ...rest, kind: "submit", visitId: visit.id, ...(actorId ? { actorId } : {}), ...(reused ? { reused } : {}) }, visit.stageKey)) : null;
  }, [send]);

  /** Runs on with prepared input until something has to be decided by a person. Nothing is ever made up. */
  const drive = useCallback(async (from: FmsTestSnapshot, plan: FmsTestPlan, prepared: FmsTestScript) => {
    const mine = session.current; stopAuto.current = false; setNote(null);
    const nameOf = (key: string | undefined) => from.run.definition.stages.find((stage) => stage.key === key)?.name ?? "this step";
    let snapshot: FmsTestSnapshot | null = from; let wasThere = false;
    while (snapshot && mine === session.current) {
      const { run: now } = snapshot;
      if (stopAuto.current) { setNote("Paused"); return; }
      if (now.status === "ready") {
        if (!prepared.start && (now.definition.startMode ?? "form") !== "manual") { setNote("Waiting for how it starts"); return; }
        const first = now.definition.stages[0]?.key;
        if (first && (plan.until === first && !plan.through || pausesRef.current.has(first))) { setNote(`Paused at ${nameOf(first)}`); return; }
        snapshot = await send(attemptFor(snapshot, { ...prepared.start, kind: "start", reused: true }, first ?? null));
        if (plan.until === first) { setNote(`${nameOf(first)} tested`); return; }
        continue;
      }
      if (now.status !== "waiting") return;
      const open = fmsTestOpenVisits(now);
      const target = open.find((visit) => visit.stageKey === plan.until);
      if (plan.until && !target && (wasThere || now.reached?.includes(plan.until))) { setNote(`${plan.through ? "Tested" : "Reached"} ${nameOf(plan.until)}`); return; }
      if (target && !plan.through) { setNote(`Paused at ${nameOf(plan.until)}`); return; }
      if (target) wasThere = true;
      const ready = open.filter((visit) => !pausesRef.current.has(visit.stageKey)).map((visit) => ({ visit, input: fmsTestPreparedInput(prepared, visit, now.inputs) })).find((item) => item.input);
      if (!ready?.input) { const held = open.find((visit) => pausesRef.current.has(visit.stageKey)); setNote(held ? `Paused at ${nameOf(held.stageKey)}` : `Waiting for input at ${nameOf((target ?? open[0])?.stageKey)}`); return; }
      snapshot = await give(snapshot, ready.visit, ready.input, true);
    }
  }, [give, send]);

  const begin = useCallback(async (options: Readonly<{ plan: FmsTestPlan; script?: FmsTestScript | undefined; starterId?: string | undefined; replayOf?: string | undefined; scenario?: FmsTestScenario | undefined }>) => {
    const mine = ++session.current; stopAuto.current = false;
    const reuse = options.script ? reusableFmsTestScript(options.script, definition) : { script: EMPTY, dropped: [] };
    setScript(reuse.script); setDropped(reuse.dropped); setRecorded(false); setError(null); setRetry(null); setHandover(null); setNote(null); setWorking({ stageKey: null });
    try {
      const starterId = options.starterId ?? reuse.script.starterId;
      const snapshot = await createFmsTestRun(flowId, definition, { starterId, replayOf: options.replayOf, ...(options.scenario ? { scenario: { id: options.scenario.id, name: options.scenario.name, expectations: options.scenario.expectations } } : {}) });
      if (mine !== session.current) return;
      const applied = apply(snapshot, true);
      setWorking(null);
      if (options.plan.auto && applied.run.status === "ready") await drive(applied, options.plan, reuse.script);
    } catch (caught) { if (mine === session.current) setError(words(caught)); } finally { if (mine === session.current) setWorking(null); }
  }, [apply, definition, drive, flowId]);

  /** Opens a stored test. Its events are shown as they were recorded; nothing runs. */
  const open = useCallback(async (runId: string) => {
    const mine = ++session.current; setError(null); setHandover(null); setRetry(null); setNote(null); setWorking({ stageKey: null });
    try {
      const snapshot = await loadFmsTestRun(runId);
      if (mine !== session.current) return;
      apply(snapshot, true); setRecorded(!isFmsTestLive(snapshot.run) || snapshot.run.mine === false); setDropped([]); setScript(fmsTestScriptFromRun(snapshot.run));
    } catch (caught) { if (mine === session.current) setError(words(caught)); } finally { if (mine === session.current) setWorking(null); }
  }, [apply]);

  const act = useCallback(async (action: FmsTestAction, stageKey: string | null = null) => { const snapshot = current.current; return snapshot ? send(attemptFor(snapshot, action, stageKey)) : null; }, [send]);
  const submit = useCallback(async (visit: FmsTestVisit, input: FmsTestStepInput) => { const snapshot = current.current; return snapshot ? give(snapshot, visit, input, false) : null; }, [give]);
  const reset = useCallback(() => { session.current += 1; current.current = null; setRun(null); setEvents([]); setShown(0); setDropped([]); setError(null); setRetry(null); setHandover(null); setNote(null); setWorking(null); setRecorded(false); }, []);
  /** Stop works at once, also while an automatic test is between two steps. */
  const stop = useCallback(async () => {
    stopAuto.current = true;
    const snapshot = current.current; if (!snapshot) return;
    session.current += 1; const mine = session.current; setWorking({ stageKey: null }); setHandover(null); setRetry(null); setNote(null); setError(null);
    // The step being worked on may finish first, so Stop asks for the newest state before it ends the test.
    for (let turn = 0; turn < 4; turn += 1) {
      try {
        const fresh = apply(await loadFmsTestRun(snapshot.run.id, current.current?.run.lastSeq ?? 0));
        if (!isFmsTestLive(fresh.run)) break;
        apply(await advanceFmsTestRun(snapshot.run.id, { kind: "cancel" }, newFmsTestKey(), fresh.run.lastSeq)); break;
      } catch (caught) { if (isStaleFmsTest(caught) && turn < 3) continue; if (mine === session.current) setError("The test could not be stopped. Check the connection and press Stop again."); break; }
    }
    if (mine === session.current) setWorking(null);
  }, [apply]);
  const proceed = useCallback(async (plan: FmsTestPlan) => { const snapshot = current.current; if (snapshot) await drive(snapshot, plan, script); }, [drive, script]);
  const togglePause = useCallback((key: string) => setPauses((keys) => { const next = new Set(keys); if (!next.delete(key)) next.add(key); return next; }), []);
  const replay = useCallback(() => setShown(0), []);

  const nodes = useMemo(() => {
    const derived = new Map(fmsTestNodes(visible));
    // "Working" is shown only while a request for that step is really on its way.
    if (working?.stageKey) derived.set(working.stageKey, { ...(derived.get(working.stageKey) ?? { visits: 0 }), state: "running", reason: undefined });
    return derived;
  }, [visible, working]);
  const routes = useMemo(() => fmsTestRoutes(visible), [visible]);
  const execution = useMemo(() => ({ nodes, routes, pauseAt: pauses }), [nodes, pauses, routes]);
  const outdated = !!run && run.fingerprint !== fmsTestFingerprint(definition);

  return { run, events, visible, script, setScript, dropped, working, error, retry, handover, note, pauses, recorded, outdated, execution, begin, open, act, submit, reset, stop, proceed, togglePause, replay,
    dismissError: () => setError(null), pauseAuto: () => { stopAuto.current = true; }, sendRetry: async () => { if (retry) await send(retry); }, sendHandover: async (handoffs: Readonly<Record<string, string>>) => { if (handover) await act({ ...handover.action, handoffs: { ...handover.action.handoffs, ...handoffs } }, null); }, cancelHandover: () => setHandover(null) };
}
export type FmsTestController = ReturnType<typeof useFmsTestRun>;
