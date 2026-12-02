import { useCallback, useEffect, useState } from "react";
import { ListChecks } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { loadCustomerStdRulesOverview, setCustomerStdRulesAuto, type CustomerStdOverview, type CustomerStdRulesOverview } from "./api";

const n = (value: number | undefined | null) => (value ?? 0).toLocaleString("en-IN");
const POLL_MS = 30_000;

/** What a rule did, in plain words. */
const METHOD_TEXT: Record<string, string> = {
  saved_spelling: "known spelling", spacing: "other spacing", repeated_letters: "repeated letters", swapped_letters: "letters swapped",
  spelling: "close spelling", phrase: "known words", several_values: "several values", other_field: "moved to the right field", blank: "left empty",
};

/** The biggest spellings left for the AI across every field (0486): deciding them yourself is free. */
export function stdRulesBiggestLeft(overview: CustomerStdRulesOverview, limit = 3) {
  return overview.fields
    .flatMap((field) => (field.ai_examples ?? []).map((example) => ({ field: field.field, label: field.label, ...example })))
    .sort((a, b) => b.customers - a.customers)
    .slice(0, limit);
}

/** Totals over every field: what rules found, what a person decides, what only the AI could do. */
export function stdRulesTotals(overview: CustomerStdRulesOverview) {
  const sum = (key: "resolved" | "applied" | "review" | "ai" | "resolved_customers" | "applied_customers") =>
    overview.fields.reduce((total, field) => total + (field[key] ?? 0), 0);
  const found = sum("resolved") + sum("applied");
  const looked = found + sum("review") + sum("ai");
  return {
    found, review: sum("review"), ai: sum("ai"), preview: sum("resolved"), previewCustomers: sum("resolved_customers"),
    applied: sum("applied"), appliedCustomers: sum("applied_customers"),
    /** Share of the spellings looked at that rules settled without the AI (a person's ones count as not settled). */
    percent: looked ? Math.floor((found / looked) * 100) : 0,
  };
}

/**
 * "Clean up by rules" (owner 2026-12-02, migration 0482): rules work first, on
 * the server, free; the AI only gets what they cannot do, and only when a person
 * starts it. While "Apply rule matches" is off the box is a preview.
 */
export function CleanUpByRules({ can, onChanged, onOpenField }: {
  can: CustomerStdOverview["can"]; onChanged: () => void; onOpenField?: ((field: string) => void) | undefined;
}) {
  const [overview, setOverview] = useState<CustomerStdRulesOverview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setOverview(await loadCustomerStdRulesOverview()); setFailure(null); } catch (reason) { setFailure(errorMessage(reason)); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);
  const toggle = async (on: boolean) => {
    setBusy(true); setFailure(null);
    try { await setCustomerStdRulesAuto(on); await load(); onChanged(); } catch (reason) { setFailure(errorMessage(reason)); } finally { setBusy(false); }
  };
  const t = overview ? stdRulesTotals(overview) : null;
  const biggest = overview ? stdRulesBiggestLeft(overview) : [];
  return (
    <div className="mb-4 rounded-2xl border border-task-border bg-task-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-task-text"><ListChecks aria-hidden className="h-5 w-5 text-gold" />Clean up by rules</h2>
          <p className="text-sm text-task-text-muted">Rules fix spellings first, free and without the AI. The AI only gets what rules cannot do.</p>
        </div>
        {can.approve && overview ? (
          overview.rules_auto
            ? <Button disabled={busy} onClick={() => void toggle(false)} variant="secondary">Stop applying rule matches</Button>
            : <Button disabled={busy || !t?.preview} onClick={() => void toggle(true)}>Apply rule matches</Button>
        ) : null}
      </div>
      {t && overview ? (
        <div className="mt-3 text-sm text-task-text">
          <p aria-live="polite">
            <span className="font-semibold">{t.percent}% without AI</span>
            {overview.rules_auto
              ? ` · ${n(t.applied)} spellings fixed by rules (${n(t.appliedCustomers)} customers)`
              : ` · Preview: rules would fix ${n(t.preview)} spellings (${n(t.previewCustomers)} customers)`}
            {` · ${n(t.review)} need you · ${n(t.ai)} left for the AI`}
            {overview.waiting ? ` · ${n(overview.waiting)} not checked yet` : ""}
          </p>
          {biggest.length ? (
            <div className="mt-2">
              <p className="font-semibold">Decide these yourself first (free, no AI):</p>
              <ul className="mt-1 space-y-1">
                {biggest.map((item) => (
                  <li className="flex flex-wrap items-center gap-2" key={`${item.field}:${item.spelling}`}>
                    <span>{item.label}: "{item.written ?? item.spelling}" · {n(item.customers)} customers</span>
                    {onOpenField ? <Button className="min-h-8 px-2 text-xs" onClick={() => onOpenField(item.field)} variant="secondary">Open {item.label}</Button> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <details className="mt-2">
            <summary className="cursor-pointer text-task-text-muted">By field</summary>
            <ul className="mt-2 space-y-2">
              {overview.fields.map((field) => (
                <li key={field.field}>
                  <span className="font-semibold">{field.label}</span>
                  {`: ${n(field.resolved + field.applied)} by rules · ${n(field.review)} need you · ${n(field.ai)} for the AI`}
                  {field.decided ? <span className="text-task-text-muted">{` (decisions in force: ${n(field.decided.rule)} by rules, ${n(field.decided.ai)} by the AI, ${n(field.decided.person)} by people)`}</span> : null}
                  {field.ai_examples?.length ? (
                    <p className="ml-4 text-task-text-muted">Left for the AI: {field.ai_examples.map((example) => `"${example.written ?? example.spelling}" (${n(example.customers)})`).join(", ")}</p>
                  ) : null}
                  {field.examples.length ? (
                    <ul className="ml-4 text-task-text-muted">
                      {field.examples.map((example) => (
                        <li key={example.spelling}>
                          "{example.spelling}" → {example.means ?? "?"}{example.method ? ` (${METHOD_TEXT[example.method] ?? example.method})` : ""} · {n(example.customers)} customers
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        </div>
      ) : null}
      {failure ? <div className="mt-2"><Notice tone="danger">{failure}</Notice></div> : null}
    </div>
  );
}
