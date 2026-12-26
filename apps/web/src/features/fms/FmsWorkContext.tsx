import { ImportedFields } from "./FmsImportedFields";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarClock, ChevronDown, ClipboardList, FileText, History, Paperclip } from "@/components/icons";
import { describeDue, fmsEmployeeStatusLabel, formatKolkataDateTime, presentFmsWorkContext, type FmsWorkContext as WorkContext, type FmsPreviousForm, type FmsPreviousFormsPage } from "@jewelos/core";
import { loadFmsWorkContext, loadFmsPreviousForms, signedFmsContextFileUrl } from "@jewelos/data/fms/work";
import { Button, Modal, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { FmsEarlierAnswersContext } from "./earlierAnswers";
import { formOutcome, formRemarks } from "./workHistory";

export function FmsWorkContext({ instanceId, instanceStageId, onRecordName, children }: { instanceId: string; instanceStageId: string; onRecordName?: ((name: string | null) => void) | undefined;
  /** The employee's own work. It then stands beside what happened before (on a phone, under the latest update). */ children?: ReactNode }) {
  const beside = useMediaQuery("(min-width: 1024px)");
  const [earlierOpen, setEarlierOpen] = useState(false);
  const nameCallback = useRef(onRecordName); nameCallback.current = onRecordName;
  const [context, setContext] = useState<WorkContext | null>(null);
  const [previous, setPrevious] = useState<FmsPreviousFormsPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [openingFile, setOpeningFile] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const openFile = async (fileId: string) => {
    setOpeningFile(fileId); setFileError(null);
    try { window.open(await signedFmsContextFileUrl(instanceId, instanceStageId, fileId), "_blank", "noopener"); }
    catch (error) { setFileError(error instanceof Error ? error.message : "Could not open this attachment"); }
    finally { setOpeningFile(null); }
  };
  useEffect(() => {
    let active = true; setContext(null); setPrevious(null); setFailed(false); nameCallback.current?.(null);
    void Promise.all([loadFmsWorkContext(instanceId, instanceStageId), loadFmsPreviousForms(instanceId, instanceStageId)])
      .then(([work, forms]) => { if (active) { setContext(work); setPrevious(forms); if (work.recordName) nameCallback.current?.(presentFmsWorkContext(work).title); } })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [instanceId, instanceStageId, attempt]);
  const more = async () => {
    if (!previous?.nextCursor || loadingMore) return;
    setLoadingMore(true); setFailed(false);
    try { const next = await loadFmsPreviousForms(instanceId, instanceStageId, previous.nextCursor);
      setPrevious(current => current ? { forms: [...current.forms, ...next.forms.filter(form => !current.forms.some(item => item.id === form.id))], nextCursor: next.nextCursor } : next);
    } catch { setFailed(true); } finally { setLoadingMore(false); }
  };
  const moreHistory = async () => {
    if (!context?.nextCursor || loadingHistory) return;
    setLoadingHistory(true); setHistoryFailed(false);
    try { const next = await loadFmsWorkContext(instanceId, instanceStageId, context.nextCursor);
      setContext(current => current ? { ...current, journey: [...current.journey, ...next.journey], nextCursor: next.nextCursor } : next);
    } catch { setHistoryFailed(true); } finally { setLoadingHistory(false); }
  };
  if (failed && !context) return <Notice>Previous form details could not be loaded. <Button onClick={() => setAttempt(n => n + 1)} variant="ghost">Retry form details</Button></Notice>;
  if (!context || !previous) return <div aria-label="Loading previous form details" className="space-y-3" role="status"><div className="skeleton h-28 rounded-2xl" /><div className="skeleton h-40 rounded-2xl" /><span className="sr-only">Loading previous form details...</span></div>;
  const work = presentFmsWorkContext(context);
  // Beside the work the newest comes first and the starting form last.
  const shownForms = children ? [...previous.forms.filter(form => !form.isInitial), ...previous.forms.filter(form => form.isInitial)] : previous.forms;
  const due = describeDue(context.dueAt);
  const showExpected = work.expectedResult && work.expectedResult !== "Complete this step and record the outcome.";
  const brief = <>
    {/* The card that opened this page already named the workflow, stage, reference and
        assignee. Only what helps finish the work is repeated: due time and instructions. */}
    {context.dueAt || work.instructions || showExpected ? <div className="space-y-2 rounded-2xl border border-gold/30 bg-gold/5 p-4">
      {context.dueAt ? <p className={cn("flex items-center gap-1.5 text-sm", due.tone === "overdue" ? "font-semibold text-danger" : "text-task-text")}><CalendarClock aria-hidden="true" className="size-4 shrink-0" />{context.dueLabel && context.dueLabel !== "Due" ? `${context.dueLabel}: ` : ""}{due.label}</p> : null}
      {work.instructions ? <div><h2 className="flex items-center gap-1.5 text-sm font-semibold text-task-text"><ClipboardList aria-hidden="true" className="size-4 text-gold-secondary" />What you need to do</h2><p className="mt-1 whitespace-pre-wrap break-words text-[0.9375rem] text-task-text">{work.instructions}</p></div> : null}
      {showExpected ? <p className="text-sm text-task-text-muted">Expected result: {work.expectedResult}</p> : null}
    </div> : null}

    {context.importedFields?.length ? <section className="space-y-3 rounded-2xl border border-task-border p-4"><h2 className="text-lg font-extrabold tracking-[-0.02em] text-task-text">Imported Data</h2><ImportedFields fields={context.importedFields} /></section> : null}
  </>;
  const remarks = context.journey.filter(item => item.remark);
  const history = <>
    {previous.forms.length ? <details className="group" open>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-1 group-[:not([open])]:border group-[:not([open])]:border-task-border group-[:not([open])]:bg-task-bg group-[:not([open])]:px-4">
        <span className="min-w-0"><h2 className="text-lg font-extrabold tracking-[-0.02em] text-task-text">Previous form answers</h2><span className="block text-xs text-task-text-muted group-open:hidden">{previous.forms.length === 1 ? "1 earlier form" : `${previous.forms.length} earlier forms`} · tap to read</span></span>
        <ChevronDown aria-hidden="true" className="size-5 shrink-0 text-task-text-muted transition-transform group-open:rotate-180" />
      </summary>
      {previous.forms.length ? <ol className="mt-2 space-y-3">{shownForms.map((form, formIndex) => <li key={form.id}><PreviousFormCard context={context} form={form} open={children ? formIndex === 0 : formIndex < 2} openingFile={openingFile} onOpenFile={openFile} /></li>)}</ol> : null}
      {previous.nextCursor ? <Button className="mt-3" disabled={loadingMore} onClick={() => void more()} variant="secondary">{loadingMore ? "Loading earlier forms..." : "Load earlier forms"}</Button> : null}
      {failed ? <div className="mt-3"><Notice>Earlier forms could not be loaded. Try again.</Notice></div> : null}
      {fileError ? <div className="mt-3"><Notice tone="danger">{fileError}</Notice></div> : null}
    </details> : null}

    {context.journey.length ? <details className="ds-card px-4 [&[open]]:pb-4" open={!!children && remarks.length > 0}><summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-task-text"><History aria-hidden="true" className="size-4 text-gold-secondary" />Earlier steps</summary>
      <ol className="mt-3 space-y-3">{context.journey.map(item => <li className="border-l-2 border-gold/40 pl-3 text-sm" key={item.id}>
        <p className="font-medium text-task-text">{item.stageName}{item.visitNumber > 1 ? ` · visit ${item.visitNumber}` : ""}</p>
        <p className="text-xs text-task-text-muted">{[fmsEmployeeStatusLabel(item.status), item.employeeName, formatKolkataDateTime(item.completedAt)].filter(Boolean).join(" · ")}</p>
        {item.remark ? <Quote>{item.remark}</Quote> : null}
      </li>)}</ol>
      {context.nextCursor ? <Button className="mt-2" disabled={loadingHistory} onClick={() => void moreHistory()} variant="ghost">Load more history</Button> : null}{historyFailed ? <Notice>More history could not be loaded. Try again.</Notice> : null}</details> : null}
  </>;
  if (!children) return <section className="space-y-4" aria-label="Work information">{brief}{history}</section>;

  // The work and what was discussed before are on the screen together: nobody has to read, press Continue and remember.
  const hasHistory = previous.forms.length > 0 || context.journey.length > 0;
  const earlier = hasHistory && !beside ? () => setEarlierOpen(true) : null;
  return <div className={cn(beside && hasHistory && "grid grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] items-start gap-5")}>
    <div className="min-w-0 space-y-4">
      <section aria-label="Work information" className="space-y-4 empty:hidden">{brief}</section>
      {!beside && hasHistory ? <LatestUpdate context={context} form={shownForms[0]} onAll={() => setEarlierOpen(true)} total={previous.forms.length} /> : null}
      <FmsEarlierAnswersContext.Provider value={earlier}>{children}</FmsEarlierAnswersContext.Provider>
    </div>
    {beside && hasHistory ? <aside aria-label="What happened before" className="sticky top-24 max-h-[calc(100dvh-7rem)] space-y-4 overflow-y-auto overscroll-contain pb-2">{history}</aside> : null}
    {earlierOpen ? <Modal mobileFullscreen onClose={() => setEarlierOpen(false)} title="What happened before" wide>
      <div className="mx-auto max-w-2xl space-y-4">{history}<Button className="min-h-12 w-full" onClick={() => setEarlierOpen(false)}>Back to my work</Button></div>
    </Modal> : null}
  </div>;
}

const Quote = ({ children }: Readonly<{ children: ReactNode }>) => <p className="mt-1.5 whitespace-pre-wrap break-words rounded-xl bg-tint-gold px-3 py-2 text-sm text-tint-gold-ink">{children}</p>;

/** On a phone: the last thing that happened, above the work; everything else is one tap away. */
function LatestUpdate({ context, form, total, onAll }: Readonly<{ context: WorkContext; form: FmsPreviousForm | undefined; total: number; onAll: () => void }>) {
  const step = [...context.journey].reverse().find(item => item.remark);
  const shown = form ? readable(context, form) : [];
  const outcome = formOutcome(shown); const said = formRemarks(shown);
  const facts = shown.filter(answer => answer !== outcome && !said.includes(answer)).slice(0, outcome || said.length ? 0 : 3);
  return <section aria-label="Latest update" className="ds-card space-y-2 p-4">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0"><p className="text-xs font-semibold text-task-text-muted">Latest update</p>
        <p className="break-words font-semibold text-task-text">{form ? nameOf(form) : step?.stageName ?? context.journey.at(-1)?.stageName}</p>
        {form ? <p className="text-xs text-task-text-muted">{metaOf(form)}</p> : null}</div>
      <Button className="min-h-11 shrink-0 px-3" onClick={onAll} type="button" variant="secondary"><History aria-hidden="true" className="size-4" />{total > 1 ? `See all ${total}` : "See all"}</Button>
    </div>
    {outcome ? <p className="break-words text-sm font-semibold text-task-text">{outcome.display}</p> : null}
    {facts.map(fact => <p className="break-words text-sm text-task-text" key={fact.label}><span className="text-task-text-muted">{fact.label}: </span>{fact.display}</p>)}
    {said.map(item => <Quote key={item.label}>{item.display}</Quote>)}
    {!said.length && step?.remark ? <Quote>{step.remark}</Quote> : null}
  </section>;
}

const nameOf = (form: FmsPreviousForm) => form.isInitial ? form.fields[0]?.formName || "Starting form" : form.stageName;
const metaOf = (form: FmsPreviousForm) => [form.submittedBy ? `Filled by ${form.submittedBy}` : null, formatKolkataDateTime(form.submittedAt) || null].filter(Boolean).join(" · ");
const readable = (context: WorkContext, form: FmsPreviousForm) => presentFmsWorkContext({ ...context, receivedFields: form.fields }).answers
  .map((answer, index) => ({ ...answer, type: form.fields[index]?.field.type ?? "text" })).filter(answer => answer.answered);

function PreviousFormCard({ context, form, open, openingFile, onOpenFile }: { context: WorkContext; form: FmsPreviousForm; open: boolean; openingFile: string | null; onOpenFile: (fileId: string) => Promise<void> }) {
  const answers = presentFmsWorkContext({ ...context, receivedFields: form.fields }).answers.map((answer, index) => ({ ...answer, received: form.fields[index] }));
  const quoted = new Set(formRemarks(readable(context, form)).map(item => item.label));
  const answered = answers.filter(answer => (answer.answered && !quoted.has(answer.label)) || answer.received?.attachment);
  const unanswered = answers.filter(answer => !answer.answered && !answer.received?.attachment);
  const said = readable(context, form); const outcome = formOutcome(said);
  const row = (answer: (typeof answers)[number], index: number) => {
    const file = answer.received?.attachment;
    return <div className="min-w-0 py-3" key={answer.received?.field.key ?? index}>
      <dt className="text-sm leading-snug text-task-text-muted">{answer.label}</dt>
      <dd className={cn("mt-1 min-w-0 whitespace-pre-wrap break-words text-base leading-snug", answer.answered || file ? "font-semibold text-task-text" : "italic text-task-text-muted")}>
        {file ? <Button className="max-w-full justify-start whitespace-normal break-words text-left" disabled={openingFile !== null} onClick={() => void onOpenFile(file.id)} variant="secondary"><Paperclip aria-hidden="true" className="size-4" />{openingFile === file.id ? "Opening..." : `Open attachment: ${file.name}`}</Button>
          : answer.answered ? answer.display : "Not answered"}
      </dd>
    </div>;
  };
  return <details className="group/form overflow-hidden ds-card" open={open}>
    <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 bg-task-muted/60 px-4 py-3">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-tint-gold text-tint-gold-ink"><FileText className="size-4" /></span>
      <span className="min-w-0 flex-1">
        <span className="block break-words font-semibold text-task-text">{nameOf(form)}</span>
        <span className="block text-xs text-task-text-muted">{metaOf(form)}</span>
        {/* Closed, the card still says how it went. */}
        {outcome ? <span className="mt-1 block break-words text-xs font-semibold text-gold-secondary group-open/form:hidden">{outcome.display}</span> : null}
      </span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-task-text-muted transition-transform group-open/form:rotate-180" />
    </summary>
    <div className="border-t border-task-border px-4 pb-2">
      {formRemarks(said).length ? <div className="pt-1">{formRemarks(said).map(item => <Quote key={item.label}><span className="block text-xs font-semibold">{item.label}</span>{item.display}</Quote>)}</div> : null}
      {answered.length || quoted.size ? <dl className="divide-y divide-task-border">{answered.map(row)}</dl> : <p className="py-3 text-sm text-task-text-muted">No answers were provided in this form.</p>}
      {unanswered.length ? <details className="border-t border-task-border py-1"><summary className="min-h-11 cursor-pointer content-center text-sm text-task-text-muted">{unanswered.length} {unanswered.length === 1 ? "question was" : "questions were"} not answered</summary><dl className="divide-y divide-task-border">{unanswered.map(row)}</dl></details> : null}
    </div>
  </details>;
}
