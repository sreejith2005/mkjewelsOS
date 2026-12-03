import { EM_RATE_FORMULAS, EM_RATE_LABELS, emRates, formatEmRate, type PerformanceCounts, type PerformanceRecordSelector } from "@jewelos/core";

type RateKey = keyof typeof EM_RATE_LABELS;
/** Each rate opens the records its numerator counts. */
const RATES: ReadonlyArray<[RateKey, PerformanceRecordSelector, "good" | "bad" | "neutral"]> = [
  ["completionPct", "completed", "good"],
  ["pendingPct", "remaining", "bad"],
  ["taskNotDonePct", "remaining", "bad"],
  ["onTimePct", "on_time", "good"],
  ["delayedRatePct", "late", "bad"],
  ["unknownTimingPct", "completed_untimed", "neutral"],
];

/**
 * EM report rates beside the existing scores (docs/REPORTS.md "EM report rates"). Computed from
 * the summed counts of this view, never by averaging per-person percentages. The Delayed Rate
 * is shown negative, as on the EM sheet; the stored rate is positive.
 */
export function EmRates({ counts, onOpen }: { counts: PerformanceCounts; onOpen: (selector: PerformanceRecordSelector, title: string) => void }) {
  const rates = emRates(counts);
  const shown = (key: RateKey) => (key === "delayedRatePct" ? rates.delayedRateDisplay : rates[key]);
  return (
    <section aria-label="EM report rates" className="mt-3 rounded-xl border border-task-border p-3">
      <h3 className="text-xs font-bold tracking-wide">EM REPORT RATES</h3>
      <p className="text-[0.6875rem] text-task-text-muted">Rates for the EM report. The Task Not Done and Delayed scores above are unchanged.</p>
      <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {RATES.map(([key, selector, tone]) => {
          const value = shown(key);
          const text = formatEmRate(value);
          const color = value === null || value === 0 ? "text-task-text-muted" : tone === "good" ? "text-success" : tone === "bad" ? "text-task-overdue" : "text-task-text";
          return (
            <li key={key}>
              <button aria-label={`${EM_RATE_LABELS[key]} ${text}`} className="min-h-16 w-full rounded-lg bg-task-muted/60 px-2 py-2 text-left hover:bg-task-muted" onClick={() => onOpen(selector, EM_RATE_LABELS[key])} title={EM_RATE_FORMULAS[key]} type="button">
                <span className="block text-[0.6875rem] font-semibold">{EM_RATE_LABELS[key]}</span>
                <span className={`block text-lg font-semibold tabular-nums ${color}`}>{text}</span>
                <span className="block text-[0.625rem] leading-snug text-task-text-muted">{EM_RATE_FORMULAS[key]}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
