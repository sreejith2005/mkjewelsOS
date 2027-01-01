import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  CHAT_OUTCOME_LABEL, CHAT_OUTCOMES, CHECK_STATE_LABEL, chatTitle, coachingNotes, conversationStatus, evidenceSeekTargets, formatAudioOffset, formatDuration, hasAnalysisOutput, hasPermission, languagesOf,
  scoreBand, SCORE_BAND_LABEL, starsOf, STAR_WORD, strengthsOf, visitLabel,
  type ActionItem, type AnalysisTranscriptSegment, type ChatOutcome, type CoachingNote, type ConversationCard, type EvidenceRef, type SalesAnalysisOutput, type StoredSalesAnalysis,
} from "@jewelos/core";
import { deleteConversation, fetchActionItems, fetchAnalysisSnapshot, fetchConversationCard, rateCoachingNote, recordingSnapshot, setChatOutcome, WorkspaceError } from "@jewelos/data";
import { useAuth } from "@/auth/AuthContext";
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Copy, Play, ThumbsDown, ThumbsUp, Trash2 } from "@/components/icons";
import { Avatar, Chip, Ring, Segmented, type Tone } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { ActionRow } from "./ActionsView";
import type { AudioPlayerHandle } from "./AudioPlayer";
import { ChatSide } from "./ChatSide";
import { DIM_STATUS, ManagerReview } from "./ManagerReview";
import { chatNeighbours, siPath, type DetailTab } from "./routes";
import { Disclosure, Drawer, ErrorState, Panel, SkeletonRows, Stars, StatusPill, useFlash, whenText } from "./ui";
import { useLoad } from "./useLoad";

const RING = { excellent: "stroke-success", good: "stroke-success", average: "stroke-warning", below: "stroke-danger" } as const;
const STEP_TONE: Readonly<Record<"done" | "partial" | "missed", Tone>> = { done: "green", partial: "amber", missed: "rose" };
type Seek = (segmentId: string) => void;

/** The moment something was said. Tapping it plays or shows that part. */
function Moments({ refs, segments, onSeek }: { refs: readonly EvidenceRef[]; segments: readonly AnalysisTranscriptSegment[]; onSeek: Seek }) {
  const targets = evidenceSeekTargets(refs, segments);
  return targets.length ? <span className="flex flex-wrap gap-1.5">{targets.map((target, index) => <button className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-tint-slate px-3 text-left text-[13px] text-tint-slate-ink hover:bg-tint-gold hover:text-tint-gold-ink md:min-h-8" key={`${target.segment_id}-${index}`} onClick={() => onSeek(target.segment_id)} type="button">
    <Play aria-hidden className="size-3 shrink-0" weight="fill" /><b className="tabular-nums">{formatAudioOffset(target.start_ms)}</b><span className="truncate">{target.quote}</span></button>)}</span> : null;
}

export function ChatDetail({ sessionId, tab, navigate }: { sessionId: string; tab: DetailTab; navigate: (path: string) => void }) {
  const { access } = useAuth();
  const card = useLoad(() => fetchConversationCard(sessionId), [sessionId], 15_000);
  const [revisionId, setRevisionId] = useState<string | undefined>(undefined);
  const snap = useLoad(() => fetchAnalysisSnapshot(sessionId, revisionId), [sessionId, revisionId], 20_000);
  const actions = useLoad(() => fetchActionItems({ session_id: sessionId }), [sessionId], 30_000);
  const [analysisId, setAnalysisId] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [flash, setFlash] = useFlash(); const [error, setError] = useState<string | null>(null);
  const player = useRef<AudioPlayerHandle>(null);
  const c = card.data; const snapshot = snap.data; const segments = snapshot?.segments ?? []; const analyses = snapshot?.analyses ?? [];
  const analysis = analyses.find((item) => item.id === analysisId) ?? analyses.at(-1) ?? null;
  const output = analysis && hasAnalysisOutput(analysis) ? analysis.output : null;
  const reviewer = snapshot?.is_reviewer ?? c?.is_reviewer ?? false;
  const playable = Boolean(c && reviewer && !c.retention_expired && c.duration_ms > 0 && ["ready", "needs_attention"].includes(c.status));
  const canCoach = reviewer && hasPermission(access, "recording.coach");
  const alerts = useLoad(async () => (canCoach ? (await recordingSnapshot(sessionId)).alerts : []), [sessionId, canCoach]);
  const reload = () => { card.reload(); snap.reload(); actions.reload(); };
  const seek: Seek = (segmentId) => {
    // A moment belongs to the transcript version its review used.
    if (analysis && snapshot && snapshot.revision_id !== analysis.transcript_revision_id) setRevisionId(analysis.transcript_revision_id);
    setActive(segmentId);
    const segment = segments.find((item) => item.segment_id === segmentId);
    if (segment && playable) player.current?.playFrom(Math.max(0, segment.start_ms - 1500));
    else if (tab !== "transcript" && !window.matchMedia?.("(min-width: 1280px)").matches) navigate(siPath.conversation(sessionId, "transcript"));
    requestAnimationFrame(() => document.getElementById(`seg-${segmentId}`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
  };
  if (!c) return <div className="space-y-4"><Button onClick={() => navigate(siPath.conversations())} type="button" variant="ghost"><ArrowLeft aria-hidden className="size-4" />Chats</Button>{card.error ? <ErrorState message={card.error} onRetry={card.reload} /> : <SkeletonRows label="Loading chat" rows={4} />}</div>;
  const status = conversationStatus(c); const near = chatNeighbours(sessionId); const score = c.analysis?.score ?? null;
  const released = analysis?.review_state === "approve" || analysis?.review_state === "edit";
  // First while it waits for the manager, last once it is done.
  const review = reviewer && analysis && snapshot ? <ManagerReview analyses={analyses} analysis={analysis} onAnalysis={setAnalysisId} onChanged={reload} sessionId={sessionId} snapshot={snapshot} /> : null;
  const pending = snapshot?.jobs.some((job) => job.state === "pending" || job.state === "leased");
  const setOutcome = async (value: ChatOutcome) => { setError(null); try { await setChatOutcome(sessionId, value); setFlash(`Marked ${CHAT_OUTCOME_LABEL[value].toLowerCase()}.`); card.reload(); } catch (cause) { setError(cause instanceof WorkspaceError ? cause.message : "Not saved."); } };

  return <div className="space-y-4">
    <header className="ds-card flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:px-5">
      <Button aria-label="Back to chats" className="size-11 p-0" onClick={() => navigate(siPath.conversations())} type="button" variant="ghost"><ArrowLeft aria-hidden className="size-5" /></Button>
      <div className="min-w-0 flex-[1_1_16rem]">
        <PageTitle>{chatTitle(c)}</PageTitle>
        <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-task-text-muted">{[c.employee_name, c.branch_name, whenText(c.created_at), c.duration_ms ? formatDuration(c.duration_ms) : "no audio", languagesOf(segments).slice(0, 3).join(", ")].filter(Boolean).join(" · ")}
          <button aria-label="Copy chat ID" className="inline-flex min-h-11 items-center gap-1 font-mono hover:text-task-text md:min-h-6" onClick={() => void navigator.clipboard?.writeText(c.id).then(() => setFlash("Chat ID copied."))} type="button">#{c.id.slice(0, 8)}<Copy aria-hidden className="size-3.5" /></button></p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {status.label === "Ready" ? null : <StatusPill status={status} />}
        {c.capture_ended_at && !c.retention_expired && (c.is_own || c.is_reviewer) ? <OutcomeSelect card={c} onChange={(value) => void setOutcome(value)} /> : c.outcome ? <Chip>{CHAT_OUTCOME_LABEL[c.outcome]}</Chip> : null}
        {score === null ? null : <Ring className={RING[scoreBand(score)]} label={`Score ${Math.round(score)} out of 100, ${SCORE_BAND_LABEL[scoreBand(score)]}`} size={56} stroke={6} value={score / 100}><span className="text-base font-extrabold tabular-nums text-task-text">{Math.round(score)}</span></Ring>}
        {reviewer && hasPermission(access, "recording.delete") && c.capture_ended_at ? <Button aria-label="Delete chat" className="size-11 p-0" onClick={() => setDeleting(true)} type="button" variant="ghost"><Trash2 aria-hidden className="size-5" /></Button> : null}
        {near.previous || near.next ? <span className="flex"><Button aria-label="Previous chat" className="size-11 p-0" disabled={!near.previous} onClick={() => navigate(siPath.conversation(near.previous!))} type="button" variant="ghost"><ChevronLeft aria-hidden /></Button><Button aria-label="Next chat" className="size-11 p-0" disabled={!near.next} onClick={() => navigate(siPath.conversation(near.next!))} type="button" variant="ghost"><ChevronRight aria-hidden /></Button></span> : null}
      </div>
    </header>
    {flash ? <Notice tone="success">{flash}</Notice> : null}{error ? <Notice tone="danger">{error}</Notice> : null}
    {status.detail && (c.stage !== "ready" || c.awaiting_review || c.retention_expired) ? <Notice tone={status.tone === "attention" ? "danger" : "neutral"}>{status.detail}</Notice> : null}
    {alerts.data?.length ? <Notice tone="danger">{alerts.data.map((alert) => <p key={alert.id}>{alert.message}</p>)}</Notice> : null}
    {snap.error && !snapshot ? <ErrorState message="The review and transcript could not be loaded." onRetry={snap.reload} /> : !snapshot ? <SkeletonRows label="Loading details" rows={3} /> : <>
      <div className="xl:hidden"><Segmented label="Show" onChange={(value) => navigate(siPath.conversation(sessionId, value))} options={[{ id: "review", label: "Review" }, { id: "transcript", label: "Recording" }]} value={tab} /></div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_25rem]">
        <div className={cn("min-w-0 space-y-4", tab === "transcript" && "hidden xl:block")}>
          {released ? null : review}
          {output && analysis ? <Review actions={actions.data?.rows ?? []} analysis={analysis} card={c} navigate={navigate} onChanged={(message) => { if (message) setFlash(message); reload(); }} onError={setError} onSeek={seek} output={output} segments={segments} />
            : c.stage === "ready" && !c.awaiting_review && !c.retention_expired ? <Panel><p className="text-sm text-task-text-muted">{pending ? "The review is being prepared." : !snapshot.revisions.length ? "No speech was found." : "This chat could not be reviewed: there was not enough to go on."}</p></Panel>
              : c.stage !== "ready" && !c.retention_expired ? <Panel><p className="text-sm text-task-text-muted">Nothing to read yet. The text and the review appear here by themselves.</p></Panel> : null}
          {released ? review : null}
        </div>
        <aside aria-label="Recording" className={cn("ds-card min-w-0 p-4 xl:sticky xl:top-20", tab === "review" && "hidden xl:block")}>
          <ChatSide active={active} canDownload={hasPermission(access, "recording.download_audio")} card={c} onChanged={reload} onPosition={(ms) => { const at = segments.find((segment) => ms >= segment.start_ms && ms < segment.end_ms + 300); if (at && at.segment_id !== active) setActive(at.segment_id); }}
            onRevision={setRevisionId} onSeek={seek} playable={playable} player={player} reviewer={reviewer} snapshot={snapshot} summary={output?.summary ?? null} tip={output?.tip ?? null} />
        </aside>
      </div></>}
    {deleting ? <DeleteDrawer onClose={() => setDeleting(false)} onDeleted={() => navigate(siPath.conversations())} sessionId={sessionId} /> : null}
  </div>;
}

function OutcomeSelect({ card, onChange }: { card: ConversationCard; onChange: (value: ChatOutcome) => void }) {
  const tone = card.outcome === "converted" ? "bg-tint-green text-tint-green-ink" : card.outcome === "lost" ? "bg-tint-rose text-tint-rose-ink" : card.outcome ? "bg-tint-amber text-tint-amber-ink" : "bg-tint-slate text-tint-slate-ink";
  return <div className="relative flex flex-col items-center"><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3.5 size-4" />
    <select aria-label="Outcome" className={cn("min-h-11 cursor-pointer appearance-none rounded-full border-0 pl-4 pr-9 text-sm font-bold", tone)} onChange={(event) => onChange(event.target.value as ChatOutcome)} title={card.outcome_source === "staff" ? `Set by ${card.outcome_by ?? "a colleague"}` : card.outcome ? "Suggested by AI. Change it if it is wrong." : "Set how it ended"} value={card.outcome ?? ""}>
      {card.outcome ? null : <option disabled value="">Set outcome</option>}{CHAT_OUTCOMES.map((value) => <option key={value} value={value}>{CHAT_OUTCOME_LABEL[value]}</option>)}
    </select><span className="text-xs text-task-text-muted">{card.outcome_source === "ai" ? "AI suggestion" : card.outcome_by ? `By ${card.outcome_by}` : ""}</span></div>;
}

function Review({ card, analysis, output: o, segments, actions, onSeek, navigate, onChanged, onError }: {
  card: ConversationCard; analysis: StoredSalesAnalysis; output: SalesAnalysisOutput; segments: readonly AnalysisTranscriptSegment[]; actions: readonly ActionItem[];
  onSeek: Seek; navigate: (path: string) => void; onChanged: (message?: string) => void; onError: (message: string) => void;
}) {
  const visit = o.customer; const facts = (["visit", "buying_for", "occasion", "how_found"] as const).map((fact) => visitLabel(fact, visit?.[fact]?.value)).filter((value): value is string => value !== null);
  const needs = o.customer_requirements; const [first, second, ...others] = o.product_interests;
  const row = (label: string, value: ReactNode) => (value ? <div><dt className="text-xs font-semibold text-task-text-muted">{label}</dt><dd className="text-[15px] text-task-text">{value}</dd></div> : null);
  const said = (list: readonly Readonly<{ text: string }>[] | undefined) => list?.map((item) => item.text).join("; ") || null;
  const asks = [...(o.customer_questions ?? []).map((item) => ({ ...item, tone: "slate" as const })), ...o.customer_concerns.map((item) => ({ ...item, tone: "amber" as const }))];
  return <>
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Customer">
        <p className="text-[15px] leading-relaxed text-task-text">{o.summary}</p>
        {facts.length ? <div className="mt-3 flex flex-wrap gap-1.5">{facts.map((fact) => <Chip key={fact} tone="gold">{fact}</Chip>)}</div> : null}
        {needs.requirements.length ? <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-task-text">{needs.requirements.map((item, index) => <li key={index}>{item.text}</li>)}</ul> : null}
      </Panel>
      <Panel title="Product interest"><dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        {row("Asked for first", first?.text)}{row("Also asked for", second ? [second, ...others].map((item) => item.text).join("; ") : null)}{row("Budget they said", needs.budget?.text)}
        {row("Likes", said(o.preferences))}{row("Another store", said(o.competitor_mentions))}{row("Not in stock", o.signals.stock_gap.detected ? card.analysis?.stock_gap ?? "Yes" : null)}{row("Why they left", said(o.purchase_blockers))}
      </dl>{first || needs.budget || o.purchase_blockers.length ? null : <p className="text-sm text-task-text-muted">Nothing said clearly.</p>}</Panel>
    </div>
    <Associate analysis={analysis} card={card} onError={onError} onSeek={onSeek} output={o} segments={segments} />
    {actions.length ? <Panel title="Next actions"><ul className="-my-3 divide-y divide-task-border">{actions.map((item) => <li key={`${item.analysis_id}-${item.action_index}`}><ActionRow item={item} navigate={navigate} onChanged={onChanged} onError={onError} readOnly={card.retention_expired} showChat={false} /></li>)}</ul></Panel> : null}
    {asks.length ? <Panel title="Questions and concerns"><ul className="flex flex-wrap gap-2">{asks.map((item, index) => { const target = evidenceSeekTargets(item.evidence, segments)[0]; return <li className="max-w-full" key={index}><button className={cn("min-h-11 max-w-full rounded-2xl px-3.5 py-2 text-left text-sm font-medium md:min-h-9", item.tone === "amber" ? "bg-tint-amber text-tint-amber-ink" : "bg-tint-slate text-tint-slate-ink")} disabled={!target} onClick={() => target && onSeek(target.segment_id)} type="button">{item.text}</button></li>; })}</ul></Panel> : null}
    <Areas analysis={analysis} onSeek={onSeek} output={o} segments={segments} />
  </>;
}

/** How the salesperson did: a star rating per area, then what to work on one note at a time. */
function Associate({ card, analysis, output, segments, onSeek, onError }: { card: ConversationCard; analysis: StoredSalesAnalysis; output: SalesAnalysisOutput; segments: readonly AnalysisTranscriptSegment[]; onSeek: Seek; onError: (message: string) => void }) {
  const [view, setView] = useState<"gaps" | "strengths" | "upsell">("gaps");
  const [at, setAt] = useState(0);
  const [marks, setMarks] = useState<Readonly<Record<string, boolean>>>(card.my_notes ?? {});
  useEffect(() => { setAt(0); setMarks(card.my_notes ?? {}); /* eslint-disable-next-line react-hooks/exhaustive-deps -- marks are ours until another review is shown */ }, [analysis.id]);
  const dims = analysis.dimensions ?? []; const notes = coachingNotes(output, (key) => dims.find((d) => d.dimension_key === key)?.label);
  const strengths = strengthsOf(output); const upsell = output.signals.upsell_opportunity.detected ? output.signals.upsell_opportunity : null;
  const lines = view === "strengths" ? strengths : view === "upsell" ? [...(upsell ? [{ text: "There was a chance to show something more.", evidence: upsell.evidence }] : []), ...output.coaching_interventions] : null;
  const note = notes[Math.min(at, notes.length - 1)];
  const rate = async (item: CoachingNote, helpful: boolean) => {
    const next = marks[item.key] === helpful ? null : helpful; const before = marks;
    setMarks(Object.fromEntries([...Object.entries(marks).filter(([key]) => key !== item.key), ...(next === null ? [] : [[item.key, next]])]) as Record<string, boolean>); // Every value is a yes or no.
    try { await rateCoachingNote(analysis.id, item.key, next); } catch (cause) { setMarks(before); onError(cause instanceof WorkspaceError ? cause.message : "Not saved."); }
  };
  return <section aria-label="Salesperson" className="ds-card min-w-0 p-4 sm:p-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3"><Avatar name={card.employee_name} size={40} /><div className="min-w-0"><h2 className="truncate font-extrabold text-task-text">{card.employee_name}</h2><p className="text-[13px] text-task-text-muted">{card.branch_name}</p></div></div>
      <Segmented label="Coaching" onChange={setView} options={[{ id: "gaps", label: "To improve", ...(notes.length ? { badge: notes.length } : {}) }, { id: "strengths", label: "Done well" }, { id: "upsell", label: "Upsell" }]} value={view} />
    </div>
    <ul className="scroll-x no-scrollbar flex gap-2 pb-1">{dims.filter((d) => d.rating !== null).map((d) => <li className="w-32 shrink-0 rounded-2xl bg-task-muted p-3" key={d.dimension_key}><Stars value={starsOf(d.rating ?? 0)} /><p className="mt-1.5 text-[13px] font-semibold leading-4 text-task-text">{d.label}</p></li>)}</ul>
    <div className="mt-3 rounded-2xl border border-task-border p-4">
      {lines ? lines.length ? <ul className="space-y-3">{lines.map((item, index) => <li className="space-y-1.5" key={index}><p className="text-[15px] font-semibold text-task-text">{item.text}</p><Moments onSeek={onSeek} refs={item.evidence} segments={segments} /></li>)}</ul> : <p className="text-sm text-task-text-muted">Nothing noted.</p>
        : note ? <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2"><p className="min-w-0 text-[13px] font-semibold text-task-text-muted">{[note.area, note.step].filter(Boolean).join(" › ") || "Coaching"}</p>{note.state ? <Chip tone={STEP_TONE[note.state]}>{CHECK_STATE_LABEL[note.state]}</Chip> : null}</div>
          <p className="text-[15px] font-semibold text-task-text">{note.gap}</p>
          {note.coach ? <p className="rounded-xl bg-tint-gold p-3 text-sm text-tint-gold-ink">{note.coach}</p> : null}
          <Moments onSeek={onSeek} refs={note.evidence} segments={segments} />
          <div className="flex items-center justify-between">
            <span className="flex">{note.ratable ? ([[true, "Useful", ThumbsUp], [false, "Not useful", ThumbsDown]] as const).map(([value, label, Icon]) => <Button aria-label={label} aria-pressed={marks[note.key] === value} className="size-11 p-0" key={label} onClick={() => void rate(note, value)} type="button" variant="ghost"><Icon aria-hidden className={cn("size-5", marks[note.key] === value && "text-gold-secondary")} weight={marks[note.key] === value ? "fill" : "regular"} /></Button>) : null}</span>
            {notes.length > 1 ? <span className="flex items-center text-[13px] tabular-nums text-task-text-muted"><Button aria-label="Previous note" className="size-11 p-0" onClick={() => setAt((at - 1 + notes.length) % notes.length)} type="button" variant="ghost"><ChevronLeft aria-hidden /></Button>{Math.min(at, notes.length - 1) + 1} of {notes.length}<Button aria-label="Next note" className="size-11 p-0" onClick={() => setAt((at + 1) % notes.length)} type="button" variant="ghost"><ChevronRight aria-hidden /></Button></span> : null}
          </div>
        </div> : <p className="text-sm text-task-text-muted">Nothing to improve was found.</p>}
    </div>
  </section>;
}

/** Each area of the score with its steps and the moments behind them. */
function Areas({ analysis, output, segments, onSeek }: { analysis: StoredSalesAnalysis; output: SalesAnalysisOutput; segments: readonly AnalysisTranscriptSegment[]; onSeek: Seek }) {
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>({});
  const dims = analysis.dimensions ?? []; const all = dims.length > 0 && dims.every((d) => open[d.dimension_key]);
  if (!dims.length) return null;
  return <Panel action={<Button onClick={() => setOpen(all ? {} : Object.fromEntries(dims.map((d) => [d.dimension_key, true])))} type="button" variant="ghost">{all ? "Collapse all" : "Expand all"}</Button>} title="How it was scored">
    <div className="space-y-2">{dims.map((d) => { const checks = (output.checks ?? []).filter((check) => check.area === d.dimension_key && check.rating !== null); return <Disclosure key={d.dimension_key} meta={d.rating === null ? <span className="text-xs text-task-text-muted">{DIM_STATUS[d.status]}</span> : <Stars value={starsOf(d.rating)} />} onToggle={(value) => setOpen({ ...open, [d.dimension_key]: value })} open={Boolean(open[d.dimension_key])} summary={d.label}>
      <div className="space-y-3"><p className="text-sm text-task-text">{d.reason}</p>
        {checks.length ? <ul className="space-y-1.5">{checks.map((check) => <li className="flex flex-wrap items-center justify-between gap-2 text-sm text-task-text" key={check.key}><span>{check.label}</span><span className="flex items-center gap-2 text-xs text-task-text-muted">{STAR_WORD[starsOf(check.rating ?? 0)]}<Stars size={14} value={starsOf(check.rating ?? 0)} /></span></li>)}</ul> : null}
        <Moments onSeek={onSeek} refs={d.evidence} segments={segments} /></div>
    </Disclosure>; })}
      {output.policy_findings.length ? <Disclosure meta={<Chip tone={output.policy_findings.some((item) => item.severity === "high") ? "rose" : "amber"}>{output.policy_findings.length}</Chip>} onToggle={(value) => setOpen({ ...open, sop: value })} open={Boolean(open.sop)} summary="SOP checks">
        <ul className="space-y-3">{output.policy_findings.map((item, index) => <li className="space-y-1.5" key={index}><p className="text-sm text-task-text"><b>{item.clause_id}</b> {item.statement}</p><Moments onSeek={onSeek} refs={item.evidence} segments={segments} /></li>)}</ul></Disclosure> : null}
    </div>
  </Panel>;
}

function DeleteDrawer({ sessionId, onClose, onDeleted }: { sessionId: string; onClose: () => void; onDeleted: () => void }) {
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const remove = async () => { setBusy(true); setError(null); try { await deleteConversation(sessionId, reason.trim()); onDeleted(); } catch (cause) { setError(cause instanceof WorkspaceError ? cause.message : "It was not deleted. Try again."); setBusy(false); } };
  return <Drawer footer={<><Button className="flex-1" onClick={onClose} type="button" variant="ghost">Keep it</Button><Button className="flex-1" disabled={busy || reason.trim().length < 3} onClick={() => void remove()} type="button" variant="danger">{busy ? "Deleting…" : "Delete chat"}</Button></>} onClose={onClose} title="Delete this chat?">
    <div className="space-y-4">{error ? <Notice tone="danger">{error}</Notice> : null}
      <p className="text-sm text-task-text">The audio, transcript and review are erased. This cannot be undone.</p>
      <label className="block"><span className="label">Reason</span><input className="field" data-autofocus maxLength={500} onChange={(event) => setReason(event.target.value)} value={reason} /></label></div>
  </Drawer>;
}
