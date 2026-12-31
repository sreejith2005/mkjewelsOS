import { Suspense, lazy, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  CalendarPlus, ChevronDown, ClipboardList, ClockClockwise, CloseCircle, Fire, Mic, PhoneCall, PhoneEnded, PhoneIncoming, PhoneOutgoing, PhonePause, PhoneSlash, Power, Prohibit, Snowflake, Sun, type IconType,
} from "@/components/icons";
import { Avatar, Card, ChoiceTile, type Tone } from "@/components/kit";
import {
  AUTO_DIAL_SECONDS, CALL_INTERESTS, CALL_OUTCOMES, callDurationLabel, callInterestLabel, callOutcomeLabel, isConnectedOutcome,
  parseCallAutofillMapping, suggestedFollowUp, suggestedOutcome, type CallFollowUpKind, type CallInterest, type CallOutcome, type CallRecord,
} from "@jewelos/core";
import { loadCall, saveCall } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Drawer, ErrorPanel, Pill, SkeletonRows } from "@/features/customers/crmUi";
import { followUpLabel, formatDateTime } from "@/features/customers/format";
import { indiaToday } from "@/features/crm/CrmShared";
import { callFormData, rememberCallForm } from "./callFormData";
import { closeCallSheet, startCountdown, useCallSession, type CallSheetTarget } from "./callSession";
import { nativeCallsVersion, onPhoneReturn, overlayBridge } from "./nativeCalls";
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

const OUTCOME_ICON: Readonly<Record<CallOutcome, IconType>> = {
  connected: PhoneCall, call_back: ClockClockwise, no_answer: PhoneSlash, busy: PhonePause, switched_off: Power, not_reachable: PhoneEnded, wrong_number: Prohibit,
};
const INTEREST_ICON: Readonly<Record<CallInterest, IconType>> = { hot: Fire, warm: Sun, cold: Snowflake, not_interested: CloseCircle };
const INTEREST_TONE: Readonly<Record<CallInterest, Tone>> = { hot: "rose", warm: "amber", cold: "slate", not_interested: "slate" };

function Choice<T extends string>({ value, options, label, onChange, labelOf, iconOf, toneOf, className }: {
  value: T | null; options: readonly T[]; label: string; onChange: (value: T) => void; labelOf: (value: T) => string; iconOf: (value: T) => IconType; toneOf: (value: T) => Tone; className: string;
}) {
  return (
    <div aria-label={label} className={cn("grid gap-2", className)} role="group">
      {options.map((option) => <ChoiceTile icon={iconOf(option)} key={option} label={labelOf(option)} onClick={() => onChange(option)} selected={value === option} tone={toneOf(option)} />)}
    </div>
  );
}

/**
 * The after-call sheet. With a Forms Library form linked (Calls > Settings, or the calling list's own) it is that form and
 * nothing else (owner 2026-12-31): sending it saves the call too, with what the phone saw as its outcome; a follow-up can be
 * added under it. Without one, or for a call saved before: how the call went, interest, notes and the next follow-up, saved on
 * the client's Timeline. From the queue, "Save and
 * call next" counts down and dials the next client.
 */
export function AfterCallSheet({ target, inline = false }: { target: CallSheetTarget; /** Part of the page instead of a panel over it. */ inline?: boolean }) {
  // The server may have answered with the call already (0633): the form is there from the first moment.
  const first = target.record ?? null;
  const [call, setCall] = useState<CallRecord | null>(first);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CallOutcome | null>(first ? first.outcome ?? suggestedOutcome(first) : null);
  const [interest, setInterest] = useState<CallInterest | null>(first?.interest ?? null);
  const [notes, setNotes] = useState(first?.notes ?? "");
  const [follow, setFollow] = useState(false);
  const [kind, setKind] = useState<CallFollowUpKind>("hot");
  const [day, setDay] = useState(indiaToday());
  const [time, setTime] = useState("11:00");
  const [touchedFollow, setTouchedFollow] = useState(false);
  const [editFollow, setEditFollow] = useState(false);
  const [formOpen, setFormOpen] = useState(!!first && !first.form_submission_id && !!(first.list?.form_template_id ?? first.interaction_form));
  // The linked form is not there for this person: the sheet asks its own questions instead.
  const [formMissing, setFormMissing] = useState(false);
  const [submission, setSubmission] = useState<string | null>(first?.form_submission_id ?? null);
  // Answers typed in the form but not sent yet: leaving asks once (0624).
  const [formEdited, setFormEdited] = useState(false);
  const [leaveAsked, setLeaveAsked] = useState(false);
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
    if (first) return;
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

  // Filled in meanwhile on the card over another app: nothing is left to do here.
  const untouched = !!call && !call.saved_at && !notes && !touchedFollow && !formEdited && !submission;
  useEffect(() => {
    if (!untouched || nativeCallsVersion() < 4 || overlayBridge()) return;
    return onPhoneReturn(() => { loadCall(target.callId, target.store).then((value) => { if (value.saved_at) closeCallSheet(); }, () => undefined); });
  }, [untouched, target.callId, target.store]);

  // A calling list's own form, else the interaction form linked for every call (migration 0595).
  const formId = call?.list?.form_template_id ?? call?.interaction_form?.id ?? null;
  const formOnly = !!formId && !formMissing && !!call && !call.saved_at && !call.form_submission_id;
  // The follow-up follows the outcome until the person changes it.
  const suggestion = useMemo(() => suggestedFollowUp(outcome, isConnectedOutcome(outcome) ? interest : null), [outcome, interest]);
  useEffect(() => {
    if (touchedFollow || call?.follow_up || formOnly) return;
    setFollow(!!suggestion);
    if (suggestion) { setKind(suggestion.kind); const parts = indiaParts(suggestion.dueAt); setDay(parts.day); setTime(parts.time); }
  }, [suggestion, touchedFollow, call?.follow_up, formOnly]);

  const connected = isConnectedOutcome(outcome);
  useEffect(() => {
    if (!formId || submission) return;
    void callFormData(formId).catch(() => undefined);
    if (!call?.list?.form_template_id) rememberCallForm(formId);
  }, [formId]);
  const formName = (call?.list?.form_template_id ? call.list.form_name : call?.interaction_form?.name) ?? "the form";
  const canNext = target.fromQueue && !!call?.list_item_id && !call.saved_at;
  // Choices saved in Calls > Settings belong to the linked form only, never to a list's own form.
  const autofill = useMemo(() => call?.list?.form_template_id ? undefined : parseCallAutofillMapping(call?.interaction_form?.autofill), [call?.list?.form_template_id, call?.interaction_form?.autofill]);
  const unsentForm = formOpen && !submission && formEdited;
  /** True when leaving may go ahead: answers typed in an unsent form are lost only on a second press. */
  const mayLeave = (what: string) => {
    if (!unsentForm || leaveAsked) return true;
    setLeaveAsked(true);
    setError(`${formName} has not been sent. Send it, or press ${what} again to leave without it.`);
    return false;
  };

  const save = async (next: boolean) => {
    if (!outcome) { setError("Choose how the call went."); return; }
    if (!mayLeave(next ? "Save and call next" : "Save call")) return;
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
  /** The linked form was sent: the call is saved with it. The phone's own answer is its outcome, read again if it was not there yet. */
  const saveWithForm = async (id: string) => {
    if (!call) return;
    setSubmission(id); setFormEdited(false); setBusy(true); setError(null);
    try {
      const seen = call.answered === null ? await loadCall(target.callId, target.store).catch(() => call) : call;
      const result = await saveCall(target.callId, {
        outcome: outcome ?? suggestedOutcome(seen) ?? "connected", interest: null, notes: "",
        follow_up: follow && day && !call.follow_up ? { kind, due_at: indiaMoment(day, time), reason: null } : null, form_submission_id: id,
      }, target.store);
      closeCallSheet();
      if (canNext && result.next) startCountdown(result.next, call.list?.id ?? null, AUTO_DIAL_SECONDS);
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void save(false); };

  const name = target.clientName ?? call?.client?.name ?? target.clientCode;
  const footer = call && formOnly ? (
    <>
      <Button disabled={busy} onClick={() => { if (mayLeave("Later")) closeCallSheet(); }} type="button" variant="ghost">Later</Button>
      {/* The form is sent, but the call could not be saved with it: only that is tried again. */}
      {submission ? <Button className="min-h-12 flex-1 rounded-2xl text-base" disabled={busy} onClick={() => void saveWithForm(submission)} type="button">{busy ? "Saving…" : "Save call"}</Button> : null}
    </>
  ) : call ? (
    <>
      <Button onClick={() => { if (mayLeave("Later")) closeCallSheet(); }} type="button" variant="ghost">Later</Button>
      {canNext ? <Button className="min-h-12 flex-[2] rounded-2xl text-base" disabled={busy} onClick={() => void save(true)} type="button">Save and call next</Button> : null}
      <Button className="min-h-12 flex-1 rounded-2xl text-base" disabled={busy} form="after-call-sheet" type="submit" variant={canNext ? "secondary" : "primary"}>{busy ? "Saving…" : "Save call"}</Button>
    </>
  ) : <Button onClick={closeCallSheet} type="button" variant="ghost">Close</Button>;

  const seconds = call?.duration_seconds ? `, ${callDurationLabel(call.duration_seconds)}` : "";
  const facts = !call ? null : (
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
  );
  const followUp = !call ? null : call.follow_up ? (
            <p className="text-sm text-task-text"><CalendarPlus aria-hidden className="mr-1 inline h-4 w-4" />{followUpLabel(call.follow_up.kind)} on {formatDateTime(call.follow_up.due_at)}</p>
          ) : (
            <div className={cn("rounded-2xl px-4 py-2.5", follow ? "bg-tint-gold text-tint-gold-ink" : "bg-task-muted text-task-text")}>
              <div className="flex items-center gap-3">
              <label className="flex min-h-11 items-center gap-2.5 text-sm font-semibold">
                <input checked={follow} className="size-5 accent-gold" onChange={(event) => { setTouchedFollow(true); setFollow(event.target.checked); }} type="checkbox" />Follow-up
              </label>
              {follow ? <button aria-expanded={editFollow} aria-label={`Change the follow-up: ${day ? formatDateTime(indiaMoment(day, time)) : ""}`} className="flex min-h-11 min-w-0 flex-1 items-center justify-end gap-2 text-right text-[15px] font-bold" onClick={() => setEditFollow(!editFollow)} type="button"><span className="min-w-0 break-words">{day ? formatDateTime(indiaMoment(day, time)) : "Choose a date"}</span><ChevronDown aria-hidden className={cn("shrink-0 transition-transform motion-reduce:transition-none", editFollow && "rotate-180")} size={18} /></button> : null}
              </div>
              {follow ? (
                <div className={cn("grid-cols-2 gap-2 pb-1.5 pt-1 text-task-text sm:grid-cols-3", editFollow || !day ? "grid" : "hidden")}>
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
          );
  const body = loadError ? <ErrorPanel message={loadError} /> : !call ? <SkeletonRows label="Loading the call" rows={4} /> : formOnly && formId ? (
        <div className="space-y-4">
          {facts}
          {submission ? <p className="text-sm text-task-text"><ClipboardList aria-hidden className="mr-1 inline h-4 w-4" />{formName} sent</p> : (
            <Suspense fallback={<SkeletonRows label="Loading the form" rows={3} />}>
              <CallForm autofill={autofill} call={{ phone: call.phone, clientName: call.client?.name ?? null, store: target.store }} onEdited={(edited) => { setFormEdited(edited); setLeaveAsked(false); }}
                onMissing={() => setFormMissing(true)} onSubmitted={(id) => void saveWithForm(id)} templateId={formId} />
            </Suspense>
          )}
          {submission ? null : followUp}
          {error ? <ErrorPanel message={error} /> : null}
        </div>
  ) : (
        <div className="space-y-4">
        <form className="space-y-4" id="after-call-sheet" onSubmit={submit}>
          {facts}

          <fieldset>
            <legend className="sr-only">Outcome</legend>
            <Choice className={inline ? "grid-cols-4 2xl:grid-cols-7" : "grid-cols-3"} iconOf={(value) => OUTCOME_ICON[value]} label="Outcome" labelOf={callOutcomeLabel} onChange={(value) => { setOutcome(value); if (!isConnectedOutcome(value)) setInterest(null); }} options={CALL_OUTCOMES} toneOf={(value) => isConnectedOutcome(value) ? "green" : "slate"} value={outcome} />
          </fieldset>

          {connected ? (
            <fieldset>
              <legend className="label">Interest</legend>
              <Choice className="grid-cols-4" iconOf={(value) => INTEREST_ICON[value]} label="Interest" labelOf={(value) => callInterestLabel(value) ?? value} onChange={setInterest} options={CALL_INTERESTS} toneOf={(value) => INTEREST_TONE[value]} value={interest} />
            </fieldset>
          ) : null}

          <label className="block"><span className="label">Notes</span>
            <textarea className="field min-h-20 rounded-2xl" maxLength={1000} onChange={(event) => setNotes(event.target.value)} placeholder="Wants to see the new bridal sets on Saturday" value={notes} />
          </label>

          {followUp}
        </form>
          {formId && !formMissing ? (
            <div>
              {submission ? <p className="text-sm text-task-text"><ClipboardList aria-hidden className="mr-1 inline h-4 w-4" />{formName} sent</p>
                : formOpen ? (
                  <Suspense fallback={<SkeletonRows label="Loading the form" rows={3} />}>
                    {/* Outside the sheet's own form, so "Send form" never also saves the call. */}
                    <CallForm autofill={autofill} call={{ phone: call.phone, clientName: call.client?.name ?? null, store: target.store }}
                      onEdited={(edited) => { setFormEdited(edited); setLeaveAsked(false); }} onSubmitted={(id) => { setSubmission(id); setFormOpen(false); setFormEdited(false); }} templateId={formId} />
                  </Suspense>
                ) : <Button onClick={() => setFormOpen(true)} type="button" variant="secondary"><ClipboardList aria-hidden className="h-4 w-4" />Fill {formName}</Button>}
            </div>
          ) : null}

          {connected ? <WhatsAppMessage callId={call.id} clientCode={target.clientCode} clientName={target.clientName ?? call.client?.name ?? null} offer={call.offer?.name ?? null} /> : null}

          {error ? <ErrorPanel message={error} /> : null}
        </div>
  );
  if (inline) return <Card title={formOnly ? formName : "How did the call go?"}>{body}<div className="mt-4 flex flex-wrap items-center gap-2">{footer}</div></Card>;
  return (
    <Drawer footer={<div className="flex w-full items-center gap-2">{footer}</div>} hero={
      <div className="flex flex-col items-center text-center">
        <Avatar name={name} size={72} tone="rose" />
        <p className="mt-2.5 max-w-full break-words px-8 text-[1.375rem] font-extrabold leading-7 tracking-[-0.02em]">{name}</p>
        <p className="mt-0.5 inline-flex items-center gap-1.5 text-sm text-hero-muted"><PhoneEnded aria-hidden size={18} weight="fill" />{!call ? target.clientCode : call.status === "dialing" ? "On the call" : `Call ended${seconds}`}</p>
        {call ? <p className="text-[13px] text-hero-muted">{target.clientCode}</p> : null}
      </div>
    } onClose={closeCallSheet} title={formOnly ? formName : "How did the call go?"}>{body}</Drawer>
  );
}
