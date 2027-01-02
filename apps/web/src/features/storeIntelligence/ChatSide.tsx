import { useEffect, useMemo, useState, type Ref } from "react";
import { formatAudioOffset, formatDuration, hasPermission, languageName, SPEAKER_LABEL, speakerName, speakerShare, voicesOf, type AnalysisSnapshot, type AnalysisTranscriptSegment, type ConversationCard, type Naming, type SpeakerRole } from "@jewelos/core";
import { AnalysisActionError, correctTranscript, fetchAiCosts, nameVoices, requestReprocess } from "@jewelos/data";
import { useAuth } from "@/auth/AuthContext";
import { ChevronDown, ChevronUp, Lightbulb } from "@/components/icons";
import { SegBar, Segmented } from "@/components/kit";
import { Button, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { fetchChatPeople } from "@jewelos/data/recordingLive";
import { PeopleBar } from "./PeopleBar";
import { AudioPlayer, type AudioPlayerHandle } from "./AudioPlayer";
import { useFlash } from "./ui";
import { useLoad } from "./useLoad";

const COLOUR: Readonly<Record<SpeakerRole, string>> = { employee: "bg-gold", customer: "bg-success", unknown: "bg-task-text-muted" };
export const Dot = ({ of }: { of: SpeakerRole }) => <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", COLOUR[of])} />;
export type TextView = "english" | "original";
export const segmentText = (segment: Pick<AnalysisTranscriptSegment, "raw_text" | "display_text" | "translation_en">, view: TextView) => (view === "english" ? segment.translation_en ?? segment.display_text ?? segment.raw_text : segment.raw_text);

export const TextChoice = (props: { value: TextView; onChange: (view: TextView) => void }) => <Segmented label="Language of the text" options={[{ id: "english", label: "English" }, { id: "original", label: "Original" }]} {...props} />;
type Line = Parameters<typeof segmentText>[0];
/** The language of a line that was not said in English. */
export const Spoken = ({ in: line }: { in: Line & Readonly<{ language: string | null }> }) => (line.translation_en ? <span className="rounded-full bg-tint-slate px-2 text-xs text-tint-slate-ink empty:hidden">{languageName(line.language)}</span> : null);
export const Words = ({ of: line, view }: { of: Line; view: TextView }) => <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-task-text">{segmentText(line, view)}{view === "original" && line.display_text ? <span className="block text-sm text-task-text-muted">{line.display_text}</span> : null}</p>;

/** The recording beside the review: the player, every word, and who spoke how much. */
export function ChatSide({ card, snapshot, active, reviewer, playable, canDownload, player, summary, tip, onSeek, onPosition, onRevision, onChanged }: {
  card: ConversationCard; snapshot: AnalysisSnapshot; active: string | null; reviewer: boolean; playable: boolean; canDownload: boolean; player: Ref<AudioPlayerHandle>; summary: string | null; tip: string | null;
  onSeek: (segmentId: string) => void; onPosition: (ms: number) => void; onRevision: (id: string | undefined) => void; onChanged: () => void;
}) {
  const [tab, setTab] = useState<"text" | "info">("text");
  const segments = snapshot.segments;
  // Before migration 0684 there is no answer: the lines then say Customer, as before.
  const people = useLoad(() => fetchChatPeople(card.id), [card.id, snapshot.revision_id]);
  const naming: Naming = { salesperson: card.employee_name, people: people.data?.people ?? [] };
  return <div className="space-y-4">
    {playable ? <AudioPlayer canDownload={canDownload} durationMs={card.duration_ms} onPosition={onPosition} ref={player} segments={segments} sessionId={card.id} /> : null}
    <Segmented label="Beside the review" onChange={setTab} options={[{ id: "text", label: "Transcript" }, { id: "info", label: "Overview" }]} value={tab} />
    {people.data ? <PeopleBar decides={people.data.decides} onChanged={people.reload} people={people.data.people} sessionId={card.id} /> : null}
    {tab === "text" ? <Transcript naming={naming} active={active} onChanged={onChanged} onRevision={onRevision} onSeek={onSeek} playable={playable} reviewer={reviewer} sessionId={card.id} snapshot={snapshot} />
      : <Overview naming={naming} segments={segments} sessionId={card.id} summary={summary} tip={tip} />}
  </div>;
}

function Overview({ naming, segments, summary, tip, sessionId }: { naming: Naming; segments: readonly AnalysisTranscriptSegment[]; summary: string | null; tip: string | null; sessionId: string }) {
  const { access } = useAuth();
  const [by, setBy] = useState<"ms" | "turns">("ms");
  const shares = speakerShare(segments, naming); const total = shares.reduce((sum, share) => sum + share[by], 0);
  return <div className="space-y-4">
    {summary ? <p className="text-[15px] leading-relaxed text-task-text">{summary}</p> : null}
    {tip ? <p className="flex gap-2 rounded-xl bg-tint-gold p-3 text-sm text-tint-gold-ink"><Lightbulb aria-hidden className="mt-0.5 size-4 shrink-0" />{tip}</p> : null}
    {total ? <section className="space-y-3"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-extrabold text-task-text">Who spoke</h3><Segmented label="Count by" onChange={setBy} options={[{ id: "ms", label: "Time" }, { id: "turns", label: "Turns" }]} value={by} /></div>
      <SegBar height={12} parts={shares.map((share) => ({ value: share[by], className: COLOUR[share.speaker] }))} />
      <ul className="space-y-1 text-sm">{shares.map((share) => <li className="flex items-center gap-2" key={share.name}><Dot of={share.speaker} /><span className="flex-1 text-task-text">{share.name}</span><span className="tabular-nums text-task-text-muted">{by === "ms" ? formatDuration(share.ms) : share.turns} · {Math.round((share[by] / total) * 100)}%</span></li>)}</ul>
    </section> : null}
    {hasPermission(access, "recording.analytics_all_branches") ? <Cost sessionId={sessionId} /> : null}
  </div>;
}

const PART = { live: "Live text", watch: "Live English and alerts", speech: "Speech to text", read: "English and names", review: "Review" } as const;
/** What the paid services charged for this chat. Chats from before 0681 have no figures. */
function Cost({ sessionId }: { sessionId: string }) {
  const { data } = useLoad(() => fetchAiCosts(sessionId), [sessionId]);
  if (!data?.parts?.length) return null;
  const row = (label: string, value: number | null, model?: string) => <li className={cn("flex justify-between gap-2", !model && "font-bold")} key={label + model}><span className="min-w-0 text-task-text">{label} {model ? <span className="break-words text-task-text-muted">{model}</span> : null}</span><span className="tabular-nums text-task-text">{value === null ? "?" : `₹${value.toFixed(2)}`}</span></li>;
  return <section className="space-y-2"><h3 className="text-sm font-extrabold text-task-text">Cost of this chat</h3>
    <ul className="space-y-1 text-sm">{data.parts.map((part) => row(PART[part.stage], part.cost_inr, `${part.seconds ? `${formatDuration(part.seconds * 1000)}, ` : ""}${part.model.replace(/^.*\.|-\d+:\d+$/g, "")}`))}{row("Total before tax", data.total_inr)}</ul></section>;
}

/** Who is who, said once for all lines of a voice. */
function Voices({ segments, busy, onName }: { segments: readonly AnalysisTranscriptSegment[]; busy: boolean; onName: (voices: Record<string, SpeakerRole>) => void }) {
  const voices = voicesOf(segments); const [open, setOpen] = useState(false);
  if (voices.length < 2) return null;
  if (!open && voices.some((v) => v.speaker === "employee") && voices.some((v) => v.speaker === "customer")) return <Button onClick={() => setOpen(true)} type="button" variant="ghost">Wrong names?</Button>;
  return <fieldset className="space-y-2 rounded-xl bg-tint-gold p-3 text-sm text-tint-gold-ink" disabled={busy}><legend className="float-left mb-2 w-full font-bold">Who is the salesperson?</legend>
    {voices.map((v) => <button className="block min-h-11 w-full rounded-xl border border-task-border bg-task-bg px-3 py-2 text-left text-task-text hover:border-gold" key={v.voice} onClick={() => { setOpen(false); onName(Object.fromEntries(voices.map((other) => [other.voice, other === v ? "employee" : "customer"]))); }} type="button"><b>Voice {v.voice}</b> “{v.sample}”</button>)}</fieldset>;
}

function Transcript({ naming, snapshot, active, onSeek, reviewer, playable, sessionId, onRevision, onChanged }: {
  naming: Naming; snapshot: AnalysisSnapshot; active: string | null; onSeek: (id: string) => void; reviewer: boolean; playable: boolean; sessionId: string; onRevision: (id: string | undefined) => void; onChanged: () => void;
}) {
  const [view, setView] = useState<TextView>("english");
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
  const act = async (action: (reason: string) => Promise<string>, reason = note.trim()) => {
    if (busy) return; if (reason.length < 3) { setError("Write a short reason first."); return; }
    setBusy(true); setError(null);
    try { setMessage(await action(reason)); setNote(""); setEditing(false); onRevision(undefined); onChanged(); } catch (cause) { setError(cause instanceof AnalysisActionError ? cause.message : "That could not be saved."); } finally { setBusy(false); }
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
      {segments.some((segment) => segment.translation_en) ? <TextChoice onChange={setView} value={view} /> : null}
      {snapshot.revisions.length > 1 ? <select aria-label="Transcript version" className="field w-auto" onChange={(event) => onRevision(event.target.value)} value={snapshot.revision_id ?? ""}>{snapshot.revisions.map((r) => <option key={r.id} value={r.id}>Version {r.revision}{r.source === "machine" ? "" : ", corrected"}</option>)}</select> : null}
    </div>
    {message ? <Notice tone="success">{message}</Notice> : null}{error ? <Notice tone="danger">{error}</Notice> : null}
    {reviewer && latest && snapshot.revision_id === latest.id && !editing ? <Voices busy={busy} onName={(voices) => void act(async () => { await nameVoices(sessionId, latest.id, voices); return "Names saved. The review is being written again."; }, "names")} segments={segments} /> : null}
    <ol className="xl:max-h-[60vh] xl:overflow-y-auto">{segments.map((segment) => {
      const d = draft[segment.segment_id]; const lit = active === segment.segment_id || matches[hit] === segment.segment_id;
      const update = (patch: Partial<{ speaker: SpeakerRole; raw_text: string }>) => setDraft({ ...draft, [segment.segment_id]: { speaker: segment.speaker, raw_text: segment.raw_text, ...d, ...patch } });
      return <li className={cn("rounded-xl px-2 py-1.5", lit && "bg-tint-gold")} id={`seg-${segment.segment_id}`} key={segment.segment_id}>
        <div className="flex items-center gap-2 text-[13px]">
          <button aria-label={`${playable ? "Play from" : "Go to"} ${formatAudioOffset(segment.start_ms)}`} className="min-h-11 min-w-11 rounded-md text-left font-semibold tabular-nums text-gold-secondary hover:underline md:min-h-7" onClick={() => onSeek(segment.segment_id)} type="button">{formatAudioOffset(segment.start_ms)}</button>
          <Dot of={segment.speaker} /><span className="min-w-0 truncate font-bold text-task-text">{speakerName(segment, naming)}</span>
          <Spoken in={segment} />
          {segment.stt_confidence !== null && segment.stt_confidence < 0.6 ? <span className="text-warning">unclear</span> : null}
        </div>
        {editing ? <div className="grid gap-2"><select aria-label="Speaker" className="field" onChange={(event) => update({ speaker: event.target.value as SpeakerRole })} value={d?.speaker ?? segment.speaker}>{(Object.keys(SPEAKER_LABEL) as SpeakerRole[]).map((role) => <option key={role} value={role}>{SPEAKER_LABEL[role]}</option>)}</select>
          <textarea aria-label="Words spoken" className="field min-h-16" onChange={(event) => update({ raw_text: event.target.value })} value={d?.raw_text ?? segment.raw_text} /></div>
          : <Words of={segment} view={view} />}
      </li>; })}</ol>
    {reviewer && snapshot.revision_id === latest?.id ? editing ? <div className="space-y-2">
      <label className="block"><span className="label">Reason</span><input className="field" maxLength={500} onChange={(event) => setNote(event.target.value)} value={note} /></label>
      <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => void act(async (reason) => { await save(reason); return "Saved as a new version. Ask for a new score to use it."; })} type="button">Save correction</Button>
        <Button disabled={busy} onClick={() => void act(async (reason) => { await requestReprocess(sessionId, reason); return "The audio is being turned into text again."; })} type="button" variant="secondary">Transcribe again</Button>
        <Button disabled={busy} onClick={() => { setEditing(false); setDraft({}); setError(null); }} type="button" variant="ghost">Cancel</Button></div>
    </div> : <Button onClick={() => { setView("original"); setDraft({}); setEditing(true); }} type="button" variant="ghost">Correct transcript</Button> : null}
  </div>;
}
