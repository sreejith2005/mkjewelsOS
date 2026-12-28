import { useEffect, useMemo, useState, type Ref } from "react";
import { formatAudioOffset, formatDuration, speakerShare, type AnalysisSnapshot, type AnalysisTranscriptSegment, type ConversationCard, type SpeakerRole } from "@jewelos/core";
import { AnalysisActionError, correctTranscript, requestReprocess } from "@jewelos/data";
import { ChevronDown, ChevronUp, Lightbulb } from "@/components/icons";
import { SegBar, Segmented } from "@/components/kit";
import { Button, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { AudioPlayer, type AudioPlayerHandle } from "./AudioPlayer";
import { useFlash } from "./ui";

export const SPEAKER: Readonly<Record<SpeakerRole, string>> = { employee: "Salesperson", customer: "Customer", unknown: "Not sure who" };
type TextView = "readable" | "original" | "english";
const segmentText = (segment: AnalysisTranscriptSegment, view: TextView) =>
  view === "readable" ? segment.display_text ?? segment.raw_text : view === "english" ? segment.translation_en ?? segment.display_text ?? segment.raw_text : segment.raw_text;

/** The recording beside the review: the player, every word, and who spoke how much. */
export function ChatSide({ card, snapshot, active, reviewer, playable, canDownload, player, summary, tip, onSeek, onPosition, onRevision, onChanged }: {
  card: ConversationCard; snapshot: AnalysisSnapshot; active: string | null; reviewer: boolean; playable: boolean; canDownload: boolean; player: Ref<AudioPlayerHandle>; summary: string | null; tip: string | null;
  onSeek: (segmentId: string) => void; onPosition: (ms: number) => void; onRevision: (id: string | undefined) => void; onChanged: () => void;
}) {
  const [tab, setTab] = useState<"text" | "info">("text");
  const segments = snapshot.segments;
  return <div className="space-y-4">
    {playable ? <AudioPlayer canDownload={canDownload} durationMs={card.duration_ms} onPosition={onPosition} ref={player} segments={segments} sessionId={card.id} /> : null}
    <Segmented label="Beside the review" onChange={setTab} options={[{ id: "text", label: "Transcript" }, { id: "info", label: "Overview" }]} value={tab} />
    {tab === "text" ? <Transcript active={active} onChanged={onChanged} onRevision={onRevision} onSeek={onSeek} playable={playable} reviewer={reviewer} sessionId={card.id} snapshot={snapshot} />
      : <Overview segments={segments} summary={summary} tip={tip} />}
  </div>;
}

function Overview({ segments, summary, tip }: { segments: readonly AnalysisTranscriptSegment[]; summary: string | null; tip: string | null }) {
  const [by, setBy] = useState<"ms" | "turns">("ms");
  const share = speakerShare(segments); const roles = (["employee", "customer", "unknown"] as const).filter((role) => share[role].turns);
  const total = roles.reduce((sum, role) => sum + share[role][by], 0);
  const colour = { employee: "bg-gold", customer: "bg-success", unknown: "bg-task-text-muted" } as const;
  return <div className="space-y-4">
    {summary ? <p className="text-[15px] leading-relaxed text-task-text">{summary}</p> : null}
    {tip ? <p className="flex gap-2 rounded-xl bg-tint-gold p-3 text-sm text-tint-gold-ink"><Lightbulb aria-hidden className="mt-0.5 size-4 shrink-0" />{tip}</p> : null}
    {total ? <section className="space-y-3"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-extrabold text-task-text">Who spoke</h3><Segmented label="Count by" onChange={setBy} options={[{ id: "ms", label: "Time" }, { id: "turns", label: "Turns" }]} value={by} /></div>
      <SegBar height={12} parts={roles.map((role) => ({ value: share[role][by], className: colour[role] }))} />
      <ul className="space-y-1 text-sm">{roles.map((role) => <li className="flex items-center gap-2" key={role}><span aria-hidden className={cn("size-2.5 rounded-full", colour[role])} /><span className="flex-1 text-task-text">{SPEAKER[role]}</span><span className="tabular-nums text-task-text-muted">{by === "ms" ? formatDuration(share[role].ms) : share[role].turns} · {Math.round((share[role][by] / total) * 100)}%</span></li>)}</ul>
    </section> : null}
  </div>;
}

function Transcript({ snapshot, active, onSeek, reviewer, playable, sessionId, onRevision, onChanged }: {
  snapshot: AnalysisSnapshot; active: string | null; onSeek: (id: string) => void; reviewer: boolean; playable: boolean; sessionId: string; onRevision: (id: string | undefined) => void; onChanged: () => void;
}) {
  const [view, setView] = useState<TextView>("readable");
  const [query, setQuery] = useState(""); const [hit, setHit] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, { speaker: SpeakerRole; raw_text: string }>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useFlash(); const [error, setError] = useState<string | null>(null);
  const segments = snapshot.segments; const latest = snapshot.revisions.at(-1);
  const matches = useMemo(() => { const q = query.trim().toLowerCase(); return q ? segments.filter((segment) => segmentText(segment, view).toLowerCase().includes(q)).map((segment) => segment.segment_id) : []; }, [query, segments, view]);
  useEffect(() => { setHit(0); }, [query]);
  useEffect(() => { const id = matches[hit]; if (id) document.getElementById(`seg-${id}`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, [hit, matches]);
  if (!snapshot.revisions.length) return <p className="text-sm text-task-text-muted">The words appear once the audio is turned into text.</p>;
  const act = async (action: (reason: string) => Promise<string>) => {
    if (busy) return; if (note.trim().length < 3) { setError("Write a short reason first."); return; }
    setBusy(true); setError(null);
    try { setMessage(await action(note.trim())); setNote(""); setEditing(false); onRevision(undefined); onChanged(); } catch (cause) { setError(cause instanceof AnalysisActionError ? cause.message : "That could not be saved."); } finally { setBusy(false); }
  };
  const save = (reason: string) => {
    const changes = segments.flatMap((segment) => {
      const d = draft[segment.segment_id]; if (!d) return [];
      const change = { segment_id: segment.segment_id, ...(d.speaker !== segment.speaker ? { speaker: d.speaker } : {}), ...(d.raw_text.trim() !== segment.raw_text ? { raw_text: d.raw_text.trim() } : {}) };
      return Object.keys(change).length > 1 ? [change] : [];
    });
    if (!changes.length || !latest) throw new AnalysisActionError("Nothing was changed.");
    return correctTranscript(sessionId, latest.id, changes, reason);
  };
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <label className="min-w-0 flex-1 basis-40"><span className="sr-only">Search transcript</span><input className="field" onChange={(event) => setQuery(event.target.value)} placeholder="Search" type="search" value={query} /></label>
      {query.trim() ? <span className="flex items-center text-sm text-task-text-muted"><span aria-live="polite">{matches.length ? `${hit + 1} of ${matches.length}` : "None"}</span>
        <Button aria-label="Previous match" className="size-11 p-0" disabled={!matches.length} onClick={() => setHit((hit - 1 + matches.length) % matches.length)} type="button" variant="ghost"><ChevronUp aria-hidden /></Button>
        <Button aria-label="Next match" className="size-11 p-0" disabled={!matches.length} onClick={() => setHit((hit + 1) % matches.length)} type="button" variant="ghost"><ChevronDown aria-hidden /></Button></span> : null}
      <select aria-label="Language of the text" className="field w-auto" onChange={(event) => setView(event.target.value as TextView)} value={view}><option value="readable">Readable</option><option value="original">As spoken</option><option value="english">English</option></select>
      {snapshot.revisions.length > 1 ? <select aria-label="Transcript version" className="field w-auto" onChange={(event) => onRevision(event.target.value)} value={snapshot.revision_id ?? ""}>{snapshot.revisions.map((r) => <option key={r.id} value={r.id}>Version {r.revision}{r.source === "machine" ? "" : ", corrected"}</option>)}</select> : null}
    </div>
    {message ? <Notice tone="success">{message}</Notice> : null}{error ? <Notice tone="danger">{error}</Notice> : null}
    <ol className="xl:max-h-[60vh] xl:overflow-y-auto">{segments.map((segment) => {
      const d = draft[segment.segment_id]; const lit = active === segment.segment_id || matches[hit] === segment.segment_id;
      const update = (patch: Partial<{ speaker: SpeakerRole; raw_text: string }>) => setDraft({ ...draft, [segment.segment_id]: { speaker: segment.speaker, raw_text: segment.raw_text, ...d, ...patch } });
      return <li className={cn("rounded-xl px-2 py-1.5", lit && "bg-tint-gold")} id={`seg-${segment.segment_id}`} key={segment.segment_id}>
        <div className="flex items-center gap-2 text-[13px]">
          <button aria-label={`${playable ? "Play from" : "Go to"} ${formatAudioOffset(segment.start_ms)}`} className="min-h-11 min-w-11 rounded-md text-left font-semibold tabular-nums text-gold-secondary hover:underline md:min-h-7" onClick={() => onSeek(segment.segment_id)} type="button">{formatAudioOffset(segment.start_ms)}</button>
          <span className={cn("font-bold", segment.speaker === "customer" ? "text-success" : segment.speaker === "employee" ? "text-task-text" : "text-task-text-muted")}>{SPEAKER[segment.speaker]}</span>
          {segment.stt_confidence !== null && segment.stt_confidence < 0.6 ? <span className="text-warning">unclear</span> : null}
        </div>
        {editing ? <div className="grid gap-2"><select aria-label="Speaker" className="field" onChange={(event) => update({ speaker: event.target.value as SpeakerRole })} value={d?.speaker ?? segment.speaker}>{(Object.keys(SPEAKER) as SpeakerRole[]).map((role) => <option key={role} value={role}>{SPEAKER[role]}</option>)}</select>
          <textarea aria-label="Words spoken" className="field min-h-16" onChange={(event) => update({ raw_text: event.target.value })} value={d?.raw_text ?? segment.raw_text} /></div>
          : <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-task-text">{segmentText(segment, view)}</p>}
      </li>; })}</ol>
    {reviewer && snapshot.revision_id === latest?.id ? editing ? <div className="space-y-2">
      <label className="block"><span className="label">Reason</span><input className="field" maxLength={500} onChange={(event) => setNote(event.target.value)} value={note} /></label>
      <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => void act(async (reason) => { await save(reason); return "Saved as a new version. Ask for a new score to use it."; })} type="button">Save correction</Button>
        <Button disabled={busy} onClick={() => void act(async (reason) => { await requestReprocess(sessionId, reason); return "The audio is being turned into text again."; })} type="button" variant="secondary">Transcribe again</Button>
        <Button disabled={busy} onClick={() => { setEditing(false); setDraft({}); setError(null); }} type="button" variant="ghost">Cancel</Button></div>
    </div> : <Button onClick={() => { setView("original"); setDraft({}); setEditing(true); }} type="button" variant="ghost">Correct transcript</Button> : null}
  </div>;
}
