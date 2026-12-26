import type { AnalysisTranscriptSegment, EvidenceRef, SalesAnalysisOutput, SpeakerRole, VisitFact } from "./analysis";

/** How a stored analysis reads on screen: stars, coaching notes, visit facts and who spoke. */

/** A 0–10 rating as one to five stars. */
export const starsOf = (rating: number): number => Math.min(5, Math.max(1, Math.round(rating / 2)));
export const STAR_WORD = ["", "Weak", "Weak", "Good", "Great", "Great"] as const;

export type CheckState = "done" | "partial" | "missed";
export const CHECK_STATE_LABEL: Readonly<Record<CheckState, string>> = { done: "Done", partial: "Partial", missed: "Missed" };
export const checkState = (rating: number): CheckState => (rating >= 7 ? "done" : rating >= 4 ? "partial" : "missed");

export type CoachingNote = Readonly<{ key: string; area: string | null; step: string | null; state: CheckState | null; gap: string; coach: string | null; evidence: readonly EvidenceRef[]; /** Can be marked useful or not. */ ratable: boolean }>;
/**
 * What to work on, weakest first: the rubric steps that were partly done or missed. An analysis without steps (older
 * worker) falls back to its general gaps and advice.
 */
export function coachingNotes(output: SalesAnalysisOutput, areaLabel: (key: string) => string | undefined): readonly CoachingNote[] {
  const notes = (output.checks ?? []).flatMap((check) => check.rating !== null && check.gap && checkState(check.rating) !== "done"
    ? [{ key: check.key, area: areaLabel(check.area) ?? null, step: check.label, state: checkState(check.rating), gap: check.gap, coach: check.coach, evidence: check.evidence, ratable: true, rating: check.rating }] : []);
  if (notes.length) return notes.sort((a, b) => a.rating - b.rating).map(({ rating: _rating, ...note }) => note);
  return output.coaching_gaps.map((gap, index) => ({ key: `gap-${index}`, area: null, step: null, state: null, gap: gap.text, coach: output.coaching_interventions[index]?.text ?? null, evidence: gap.evidence, ratable: false }));
}
/** The steps done well, best first, after the strengths the analysis names. */
export function strengthsOf(output: SalesAnalysisOutput): readonly Readonly<{ text: string; evidence: readonly EvidenceRef[] }>[] {
  const done = [...(output.checks ?? [])].filter((check) => check.rating !== null && checkState(check.rating) === "done").sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
  return [...output.coaching_strengths, ...done.map((check) => ({ text: check.label, evidence: check.evidence }))].slice(0, 6);
}

/** Values the analysis may use for each fact (0649 recording_output_v2_ok), in words. */
export const VISIT_LABEL: Readonly<Record<VisitFact, Readonly<Record<string, string>>>> = {
  visit: { first_visit: "First visit", returning: "Been here before" },
  buying_for: { self: "For self", partner: "For partner", family: "For family", gift: "A gift", other: "Someone else" },
  occasion: { wedding: "Wedding", engagement: "Engagement", anniversary: "Anniversary", birthday: "Birthday", festival: "Festival", baby: "New baby", daily_wear: "Daily wear", investment: "Investment", other: "Other occasion" },
  how_found: { walked_by: "Walked by", referral: "Referred", existing_customer: "Existing customer", social_media: "Social media", online_search: "Online search", advertisement: "Advertisement", event: "Event", other: "Another way" },
};
export const visitLabel = (fact: VisitFact, value: string | null | undefined): string | null => (value ? VISIT_LABEL[fact][value] ?? null : null);

export type SpeakerShare = Readonly<Record<SpeakerRole, Readonly<{ ms: number; turns: number }>>>;
/** Speaking time and turns. A turn ends when someone else speaks. */
export function speakerShare(segments: readonly AnalysisTranscriptSegment[]): SpeakerShare {
  const totals: Record<SpeakerRole, { ms: number; turns: number }> = { employee: { ms: 0, turns: 0 }, customer: { ms: 0, turns: 0 }, unknown: { ms: 0, turns: 0 } };
  let previous: SpeakerRole | null = null;
  for (const segment of segments) {
    if (!segment.raw_text.trim()) continue;
    totals[segment.speaker].ms += Math.max(0, segment.end_ms - segment.start_ms);
    if (segment.speaker !== previous) totals[segment.speaker].turns += 1;
    previous = segment.speaker;
  }
  return totals;
}
export type SpeechBar = Readonly<{ level: number; speaker: SpeakerRole | null }>;
/** The conversation as `count` bars: how much was said in each stretch (0–1) and mostly by whom. */
export function speechBars(segments: readonly AnalysisTranscriptSegment[], durationMs: number, count = 64): readonly SpeechBar[] {
  const step = Math.max(durationMs, 1) / count;
  const bars = Array.from({ length: count }, () => ({ employee: 0, customer: 0, unknown: 0 }));
  for (const segment of segments) {
    const words = segment.raw_text.trim() ? segment.raw_text.trim().split(/\s+/).length : 0;
    if (!words) continue;
    const end = Math.max(segment.end_ms, segment.start_ms + 1);
    for (let i = Math.max(0, Math.floor(segment.start_ms / step)); i < count && i * step < end; i += 1) {
      const shared = Math.min(end, (i + 1) * step) - Math.max(segment.start_ms, i * step);
      bars[i]![segment.speaker] += words * Math.max(0, shared) / (end - segment.start_ms); // i stays below count.
    }
  }
  const totals = bars.map((bar) => bar.employee + bar.customer + bar.unknown);
  const top = Math.max(...totals, 0);
  return bars.map((bar, i) => ({ level: top ? totals[i]! / top : 0, speaker: totals[i] ? (["employee", "customer", "unknown"] as const).reduce((best, role) => (bar[role] > bar[best] ? role : best)) : null })); // Same length as bars.
}
/** Languages heard, by name, most used first. */
export function languagesOf(segments: readonly AnalysisTranscriptSegment[]): readonly string[] {
  const names: Readonly<Record<string, string>> = { hi: "Hindi", en: "English", mr: "Marathi", gu: "Gujarati", ta: "Tamil", te: "Telugu", bn: "Bengali", pa: "Punjabi", ur: "Urdu", kn: "Kannada", ml: "Malayalam" };
  const counts = new Map<string, number>();
  for (const segment of segments) { const name = segment.language ? names[segment.language.slice(0, 2)] : undefined; if (name) counts.set(name, (counts.get(name) ?? 0) + segment.raw_text.length); }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}
