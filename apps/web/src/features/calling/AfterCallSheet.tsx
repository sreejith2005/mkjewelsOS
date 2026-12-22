import { Suspense, lazy, useEffect, useMemo, useState, type FormEvent } from "react";
import { CalendarPlus, ClipboardList, Mic, PhoneIncoming, PhoneOutgoing } from "@/components/icons";
import {
  AUTO_DIAL_SECONDS, CALL_INTERESTS, CALL_OUTCOMES, callDurationLabel, callInterestLabel, callOutcomeLabel, isConnectedOutcome,
  suggestedFollowUp, suggestedOutcome, type CallFollowUpKind, type CallInterest, type CallOutcome, type CallRecord,
} from "@jewelos/core";
import { loadCall, saveCall } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Drawer, ErrorPanel, Pill, SkeletonRows } from "@/features/customers/crmUi";
import { followUpLabel, formatDateTime } from "@/features/customers/format";
import { indiaToday } from "@/features/crm/CrmShared";
import { closeCallSheet, startCountdown, useCallSession, type CallSheetTarget } from "./callSession";
import { WhatsAppMessage } from "./WhatsAppButtons";

const CallForm = lazy(() => import("./CallForm").then((module) => ({ default: module.CallForm })));

const KINDS: readonly CallFollowUpKind[] = ["hot", "call_later", "retry", "cold", "three_month", "not_bought", "other"];

/** A moment as its day and time in India, for the date and time boxes. */
export function indiaParts(at: Date): Readonly<{ day: string; time: string }> {
  const shifted = new Date(at.getTime() + 330 * 60_000).toISOString();
  return { day: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

/** A day and time typed in India, as an instant. */
export function indiaMoment(day: string, time: string): string {
  return new Date(`${day}T${time || "11:00"}:00+05:30`).toISOString();
}

function Choice<T extends string>({ value, options, label, onChange, labelOf }: { value: T | null; options: readonly T[]; label: string; onChange: (value: T) => void; labelOf: (value: T) => string }) {
  return (
    <div aria-label={label} className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="group">
      {options.map((option) => (
        <button aria-pressed={value === option} className={cn(
          "min-h-11 rounded-lg border px-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none",
          value === option ? "border-task-text bg-task-text text-task-bg" : "border-task-border text-task-text hover:border-task-text-muted",
        )} key={option} onClick={() => onChange(option)} type="button">{labelOf(option)}</button>
      ))}
    </div>
  );
}

/**
 * The after-call sheet (Runo's interaction form): how the call went, interest, notes and the next follow-up, saved on
 * the client's Timeline. A calling list may also ask for one of its Forms Library forms. From the queue, "Save and
 * call next" counts down and dials the next client.
 */
export function AfterCallSheet({ target }: { target: CallSheetTarget }) {
  const [call, setCall] = useState<CallRecord | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [interest, setInterest] = useState<CallInterest | null>(null);
  const [notes, setNotes] = useState("");
  const [follow, setFollow] = useState(false);
  const [kind, setKind] = useState<CallFollowUpKind>("hot");
  const [day, setDay] = useState(indiaToday());
  const [time, setTime] = useState("11:00");
  const [touchedFollow, setTouchedFollow] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [submission, setSubmission] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { round } = useCallSession();

  // Opened while the call was still going (placed from the app): what the phone saw, once it has handed the call over.
  useEffect(() => {
    if (call?.status !== "dialing") return;
    let live = true;
    loadCall(target.callId, target.store).then((value) => {
      if (!live || value.status === "dialing") return;
      setCall(value);
      setOutcome((current) => current ?? suggestedOutcome(value));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [round]);

  useEffect(() => {
    let live = true;
    loadCall(target.callId, target.store)
      .then((value) => {
        if (!live) return;
        setCall(value);
        // Opened again (a call already saved): its answers; otherwise what the phone saw.
        setOutcome(value.outcome ?? suggestedOutcome(value));
        setInterest(value.interest);
        setNotes(value.notes ?? "");
        if (value.form_submission_id) setSubmission(value.form_submission_id);
        // The linked interaction form opens at once (migration 0595).
        else if (value.list?.form_template_id ?? value.interaction_form) setFormOpen(true);
      })
      .catch((caught: unknown) => { if (live) setLoadError(errorMessage(caught)); });
    return () => { live = false; };
  }, [target.callId, target.store]);

  // The follow-up follows the outcome until the person changes it.
  const suggestion = useMemo(() => suggestedFollowUp(outcome, isConnectedOutcome(outcome) ? interest : null), [outcome, interest]);
  useEffect(() => {
    if (touchedFollow || call?.follow_up) return;
    setFollow(!!suggestion);
    if (suggestion) { setKind(suggestion.kind); const parts = indiaParts(suggestion.dueAt); setDay(parts.day); setTime(parts.time); }
  }, [suggestion, touchedFollow, call?.follow_up]);

  const connected = isConnectedOutcome(outcome);
  // A calling list's own form, else the interaction form linked for every call (migration 0595).
  const formId = call?.list?.form_template_id ?? call?.interaction_form?.id ?? null;
  const formName = (call?.list?.form_template_id ? call.list.form_name : call?.interaction_form?.name) ?? "the form";
  const canNext = target.fromQueue && !!call?.list_item_id && !call.saved_at;

  const save = async (next: boolean) => {
    if (!outcome) { setError("Choose how the call went."); return; }
    if (follow && !day) { setError("Choose the follow-up date."); return; }
    setBusy(true); setError(null);
    try {
      const result = await saveCall(target.callId, {
        outcome, interest: connected ? interest : null, notes,
        follow_up: follow && !call?.follow_up ? { kind, due_at: indiaMoment(day, time), reason: notes.trim() || null } : null,
        form_submission_id: submission,
      }, target.store);
      closeCallSheet();
      if (next && result.next) startCountdown(result.next, call?.list?.id ?? null, AUTO_DIAL_SECONDS);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void save(false); };

  const name = target.clientName ?? call?.client?.name ?? target.clientCode;
  const footer = call ? (
    <>
      <Button onClick={closeCallSheet} type="button" variant="ghost">Later</Button>
      {canNext ? <Button disabled={busy} onClick={() => void save(true)} type="button" variant="secondary">Save and call next</Button> : null}
      <Button disabled={busy} form="after-call-sheet" type="submit">{busy ? "Saving…" : "Save call"}</Button>
    </>
  ) : <Button onClick={closeCallSheet} type="button" variant="ghost">Close</Button>;

  return (
    <Drawer description={`${name} · ${target.clientCode}`} footer={footer} onClose={closeCallSheet} title="How did the call go?">
      {loadError ? <ErrorPanel message={loadError} /> : !call ? <SkeletonRows label="Loading the call" rows={4} /> : (
        <form className="space-y-4" id="after-call-sheet" onSubmit={submit}>
          <div className="flex flex-wrap items-center gap-1.5 text-sm text-task-text-muted" data-testid="call-facts">
            {call.direction === "inbound" ? <PhoneIncoming aria-hidden className="h-4 w-4" /> : <PhoneOutgoing aria-hidden className="h-4 w-4" />}
            <span>{formatDateTime(call.started_at ?? call.dialed_at)}</span>
            <span>· {call.device_outcome}</span>
            {call.duration_seconds ? <span>· {callDurationLabel(call.duration_seconds)}</span> : null}
            {call.recording_status === "uploaded" || call.recording_status === "pending" ? <Pill icon={<Mic />} tone="muted">{call.recording_status === "uploaded" ? "Recorded" : "Recording uploading"}</Pill> : null}
            {call.channel === "whatsapp" ? <Pill tone="muted">WhatsApp</Pill> : null}
            {call.offer ? <Pill tone="gold">{call.offer.name}</Pill> : null}
            {call.list ? <Pill tone="gold">{call.list.name}</Pill> : null}
            {call.saved_at ? <Pill tone="success">Saved</Pill> : null}
          </div>

          <fieldset>
            <legend className="label">Outcome</legend>
            <Choice label="Outcome" labelOf={callOutcomeLabel} onChange={(value) => { setOutcome(value); if (!isConnectedOutcome(value)) setInterest(null); }} options={CALL_OUTCOMES} value={outcome} />
          </fieldset>

          {connected ? (
            <fieldset>
              <legend className="label">Interest</legend>
              <Choice label="Interest" labelOf={(value) => callInterestLabel(value) ?? value} onChange={setInterest} options={CALL_INTERESTS} value={interest} />
            </fieldset>
          ) : null}

          <label className="block"><span className="label">Notes</span>
            <textarea className="field min-h-24" maxLength={1000} onChange={(event) => setNotes(event.target.value)} placeholder="Wants to see the new bridal sets on Saturday" value={notes} />
          </label>

          {call.follow_up ? (
            <p className="text-sm text-task-text"><CalendarPlus aria-hidden className="mr-1 inline h-4 w-4" />{followUpLabel(call.follow_up.kind)} on {formatDateTime(call.follow_up.due_at)}</p>
          ) : (
            <div className="space-y-2 border-t border-task-border pt-3">
              <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-task-text">
                <input checked={follow} className="h-4 w-4" onChange={(event) => { setTouchedFollow(true); setFollow(event.target.checked); }} type="checkbox" />Follow-up
              </label>
              {follow ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <label className="col-span-2 block sm:col-span-1"><span className="label">Kind</span>
                    <select className="field" onChange={(event) => { setTouchedFollow(true); setKind(event.target.value as CallFollowUpKind); }} value={kind}>
                      {KINDS.map((item) => <option key={item} value={item}>{followUpLabel(item)}</option>)}
                    </select>
                  </label>
                  <label className="block"><span className="label">Date</span><input className="field" min={indiaToday()} onChange={(event) => { setTouchedFollow(true); setDay(event.target.value); }} type="date" value={day} /></label>
                  <label className="block"><span className="label">Time</span><input className="field" onChange={(event) => { setTouchedFollow(true); setTime(event.target.value); }} type="time" value={time} /></label>
                </div>
              ) : null}
            </div>
          )}

          {formId ? (
            <div className="border-t border-task-border pt-3">
              {submission ? <p className="text-sm text-task-text"><ClipboardList aria-hidden className="mr-1 inline h-4 w-4" />{formName} sent</p>
                : formOpen ? (
                  <Suspense fallback={<SkeletonRows label="Loading the form" rows={3} />}>
                    <CallForm onSubmitted={(id) => { setSubmission(id); setFormOpen(false); }} templateId={formId} />
                  </Suspense>
                ) : <Button onClick={() => setFormOpen(true)} type="button" variant="secondary"><ClipboardList aria-hidden className="h-4 w-4" />Fill {formName}</Button>}
            </div>
          ) : null}

          {connected ? <WhatsAppMessage callId={call.id} clientCode={target.clientCode} clientName={target.clientName ?? call.client?.name ?? null} offer={call.offer?.name ?? null} /> : null}

          {error ? <ErrorPanel message={error} /> : null}
        </form>
      )}
    </Drawer>
  );
}
