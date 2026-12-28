import { useMemo, useState } from "react";
import { compareSalesAnalyses, QUALITY_REASON, type AnalysisSnapshot, type SalesDimensionStatus, type StoredSalesAnalysis } from "@jewelos/core";
import { AnalysisActionError, requestRescore, reviewAnalysis, type DimensionOverride } from "@jewelos/data";
import { Button, Notice } from "@/components/ui";
import { Panel, useFlash, whenText } from "./ui";

export const DIM_STATUS: Readonly<Record<SalesDimensionStatus, string>> = { assessed: "Scored", not_applicable: "Did not apply", insufficient_evidence: "Not enough to judge" };
const REVIEW: Readonly<Record<string, string>> = { approve: "Approved", flag: "Flagged", unflag: "Flag removed", edit: "Scores changed", comment: "Comment" };
type Override = { status: SalesDimensionStatus; rating: string; reason: string };

/** Approve, flag, comment, change scores or ask for a new score. Approving is what shows the review to the salesperson. */
export function ManagerReview({ analysis, analyses, snapshot, sessionId, onAnalysis, onChanged }: {
  analysis: StoredSalesAnalysis; analyses: readonly StoredSalesAnalysis[]; snapshot: AnalysisSnapshot; sessionId: string; onAnalysis: (id: string) => void; onChanged: () => void;
}) {
  const released = analysis.review_state === "approve" || analysis.review_state === "edit";
  const [more, setMore] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useFlash();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const previous = analysis.supersedes_id ? analyses.find((item) => item.id === analysis.supersedes_id) ?? null : null;
  const change = useMemo(() => (previous ? compareSalesAnalyses(previous, analysis) : null), [analysis, previous]);
  const pending = snapshot.jobs.some((job) => job.state === "pending" || job.state === "leased");
  const dead = !pending && snapshot.jobs.at(-1)?.state === "dead";
  const act = async (action: () => Promise<string>) => {
    if (busy) return; setBusy(true); setError(null);
    try { setMessage(await action()); setNote(""); onChanged(); } catch (cause) { setError(cause instanceof AnalysisActionError ? cause.message : "That could not be saved."); } finally { setBusy(false); }
  };
  const needNote = () => { if (note.trim().length < 3) throw new AnalysisActionError("Write a short reason first."); return note.trim(); };
  const review = (action: "approve" | "flag" | "unflag" | "comment", done: string) => void act(async () => { await reviewAnalysis(analysis.id, action, action === "flag" || action === "comment" ? needNote() : note.trim() || null); return done; });
  const saveScores = () => void act(async () => {
    const list: DimensionOverride[] = Object.entries(overrides).filter(([, v]) => v.reason.trim()).map(([key, v]) => ({ key, status: v.status, rating: v.status === "assessed" ? Number(v.rating) : null, reason: v.reason.trim() }));
    if (!list.length) throw new AnalysisActionError("Give a reason for each area you change.");
    if (list.some((item) => item.rating !== null && (!Number.isInteger(item.rating) || item.rating < 0 || item.rating > 10))) throw new AnalysisActionError("Ratings are whole numbers from 0 to 10.");
    await reviewAnalysis(analysis.id, "edit", needNote(), list); setEditing(false); return "Scores saved. The AI's scores stay on record.";
  });
  return <Panel action={<div className="flex flex-wrap gap-2">
    {released ? null : <Button disabled={busy} onClick={() => review("approve", "Approved. The salesperson can see it now.")} type="button">Approve</Button>}
    <Button aria-expanded={more} onClick={() => setMore((value) => !value)} type="button" variant="secondary">{more ? "Close" : "More"}</Button>
  </div>} info="The salesperson sees the review and coaching once you approve it or change the scores. Ratings are the AI's reading of what was said." title={released ? "Reviewed" : "Waiting for your review"}>
    {pending ? <Notice>A new score is on its way.</Notice> : dead ? <Notice tone="danger">The last attempt to score this chat failed. Ask for a new score to try again.</Notice> : null}
    {message ? <Notice tone="success">{message}</Notice> : null}{error ? <Notice tone="danger">{error}</Notice> : null}
    {more ? <div className="mt-3 space-y-3">
      {analysis.status_reasons.length ? <p className="text-sm text-task-text-muted">Read with care: {analysis.status_reasons.map((reason) => QUALITY_REASON[reason] ?? reason).join(", ").toLowerCase()}.</p> : null}
      <label className="block"><span className="label">Note or reason</span><textarea className="field min-h-16" maxLength={2000} onChange={(event) => setNote(event.target.value)} value={note} /></label>
      <div className="flex flex-wrap gap-2">
        {analysis.review_state === "flag" ? <Button disabled={busy} onClick={() => review("unflag", "Flag removed.")} type="button" variant="secondary">Remove flag</Button> : <Button disabled={busy} onClick={() => review("flag", "Flagged.")} type="button" variant="secondary">Flag</Button>}
        <Button disabled={busy} onClick={() => review("comment", "Comment saved.")} type="button" variant="secondary">Comment</Button>
        <Button disabled={busy} onClick={() => { setEditing((value) => !value); setOverrides({}); }} type="button" variant="secondary">Change scores</Button>
        <Button disabled={busy} onClick={() => void act(async () => (await requestRescore(sessionId, needNote())).alreadyRequested ? "A new score was already asked for." : "A new score is on its way. This one is kept.")} type="button" variant="secondary">Score again</Button>
        {analyses.length > 1 ? <select aria-label="Score version" className="field w-auto" onChange={(event) => onAnalysis(event.target.value)} value={analysis.id}>{analyses.map((item, index) => <option key={item.id} value={item.id}>Score {index + 1}, {whenText(item.created_at)}</option>)}</select> : null}
      </div>
      {editing ? <div className="space-y-2">{analysis.dimensions?.map((d) => {
        const o = overrides[d.dimension_key] ?? { status: d.status, rating: String(d.rating ?? ""), reason: "" };
        const update = (patch: Partial<Override>) => setOverrides({ ...overrides, [d.dimension_key]: { ...o, ...patch } });
        return <fieldset className="grid gap-2 rounded-xl border border-task-border p-3 md:grid-cols-[1fr_auto_auto]" key={d.dimension_key}><legend className="px-1 text-sm font-semibold text-task-text">{d.label}</legend>
          <input aria-label={`${d.label} reason`} className="field" onChange={(e) => update({ reason: e.target.value })} placeholder="Why you changed it" value={o.reason} />
          <select aria-label={`${d.label} status`} className="field w-auto" onChange={(e) => update({ status: e.target.value as SalesDimensionStatus })} value={o.status}>{(Object.keys(DIM_STATUS) as SalesDimensionStatus[]).map((s) => <option key={s} value={s}>{DIM_STATUS[s]}</option>)}</select>
          <input aria-label={`${d.label} rating`} className="field w-24" disabled={o.status !== "assessed"} inputMode="numeric" max={10} min={0} onChange={(e) => update({ rating: e.target.value })} type="number" value={o.rating} />
        </fieldset>; })}<Button disabled={busy} onClick={saveScores} type="button">Save scores</Button></div> : null}
      {change ? <ul className="list-disc space-y-0.5 pl-5 text-sm text-task-text">
        {change.total.delta !== null ? <li>Score {change.total.from?.toFixed(0)} → {change.total.to?.toFixed(0)}</li> : null}
        {change.dimensions.map((d) => <li key={d.key}>{d.label}: {d.from?.rating ?? "—"} → {d.to?.rating ?? "—"}</li>)}</ul> : null}
      {analysis.reviews?.length ? <ul className="space-y-1 text-sm text-task-text">{analysis.reviews.map((r) => <li key={r.id}><span className="text-task-text-muted">{whenText(r.created_at)}</span> {REVIEW[r.action]}{r.reviewed_total != null ? `, ${r.reviewed_total.toFixed(0)}` : ""}{r.note ? `: ${r.note}` : ""}</li>)}</ul> : null}
      <p className="text-xs text-task-text-muted">Score areas v{analysis.rubric_version}, {analysis.sop_version ? `SOP v${analysis.sop_version}` : "no approved SOP"}, {analysis.analyzer_model}{analysis.fallback_used ? " (backup)" : ""}</p>
    </div> : null}
  </Panel>;
}
