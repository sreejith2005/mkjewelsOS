import { useEffect, useMemo, useState } from "react";
import {
  CALL_AUTOFILL_LABELS, CALL_AUTOFILL_SOURCES, callAutofillCandidates, callAutofillChoices, parseCallAutofillMapping,
  type CallAutofillMapping, type CallAutofillSource, type FormFieldDefinition,
} from "@jewelos/core";
import { saveInteractionFormAutofill } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SkeletonRows } from "@/features/customers/crmUi";

const AUTO = "__auto";
const NONE = "__none";

/**
 * Calls > Settings > Interaction form, under the linked form (migration 0624): which question each call source fills.
 * Safe matches are used without saving anything; a choice is saved only to correct one, or "None" to switch it off.
 */
export function CallFormAutofill({ formId, saved }: { formId: string; saved: unknown }) {
  const [fields, setFields] = useState<readonly FormFieldDefinition[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<CallAutofillMapping>(() => parseCallAutofillMapping(saved));
  const [stored, setStored] = useState<CallAutofillMapping>(() => parseCallAutofillMapping(saved));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setFields(null); setLoadError(null);
    const initial = parseCallAutofillMapping(saved);
    setMapping(initial); setStored(initial); setNote(null);
    // The Forms Library code loads only here, when Settings shows a linked form.
    import("@/features/forms/api").then((forms) => forms.loadTaskForms([formId], []))
      .then((loaded) => { if (live) setFields(loaded.bundles.find((item) => item.id === formId)?.fields ?? []); })
      .catch((caught: unknown) => { if (live) setLoadError(errorMessage(caught)); });
    return () => { live = false; };
    // A new link, or new saved choices from the server, start again.
  }, [formId, saved]);
  const choices = useMemo(() => fields ? callAutofillChoices(fields, mapping) : [], [fields, mapping]);
  const changed = JSON.stringify(mapping) !== JSON.stringify(stored);

  if (loadError) return <p className="mt-3 text-xs text-danger" role="alert">{loadError}</p>;
  if (!fields) return <div className="mt-3"><SkeletonRows label="Loading the form" rows={2} /></div>;

  const choose = (source: CallAutofillSource, value: string) => {
    setNote(null);
    setMapping((current) => {
      const next: Partial<Record<CallAutofillSource, string | null>> = { ...current };
      if (value === AUTO) delete next[source]; else next[source] = value === NONE ? null : value;
      return next;
    });
  };
  const save = async () => {
    setBusy(true); setNote(null);
    try { const next = await saveInteractionFormAutofill(formId, mapping); setMapping(next); setStored(next); setNote("Saved"); }
    catch (caught) { setNote(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  const labelOf = (key: string | null) => fields.find((field) => field.key === key)?.label ?? key ?? "";

  return (
    <div className="mt-4 border-t border-task-border pt-3" data-testid="calls-form-autofill">
      <p className="text-sm font-semibold text-task-text">Opens filled in</p>
      <div className="mt-2 grid gap-2">
        {CALL_AUTOFILL_SOURCES.map((source) => {
          const choice = choices.find((item) => item.source === source)!;
          const candidates = callAutofillCandidates(fields, source);
          const value = Object.hasOwn(mapping, source) && !choice.stale ? mapping[source] === null ? NONE : mapping[source]! : AUTO;
          return (
            <label className="grid gap-1 sm:grid-cols-[9rem_1fr] sm:items-center" key={source}>
              <span className="text-sm text-task-text">{CALL_AUTOFILL_LABELS[source]}</span>
              {choice.origin === "form" ? <span className="text-sm text-task-text-muted">{labelOf(choice.fieldKey)} (set in Form Builder)</span> : (
                <select aria-label={CALL_AUTOFILL_LABELS[source]} className="field h-10 py-0 text-sm" disabled={busy} onChange={(event) => choose(source, event.target.value)} value={value}>
                  <option value={AUTO}>{choice.origin === "suggested" || (choice.stale && choice.fieldKey) ? `Automatic: ${labelOf(choice.fieldKey)}` : "Automatic: no clear question"}</option>
                  <option value={NONE}>None</option>
                  {candidates.map((field) => <option key={field.key} value={field.key}>{field.label || field.key}</option>)}
                </select>
              )}
              {choice.stale ? <span className="text-xs text-task-overdue sm:col-start-2">The saved question is no longer in this form.</span> : null}
            </label>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-3">
        {changed ? <Button className="min-h-10" disabled={busy} onClick={() => void save()} type="button">{busy ? "Saving…" : "Save"}</Button> : null}
        {note ? <span className={cn("text-xs", note === "Saved" ? "text-success" : "text-danger")} role="status">{note}</span> : null}
      </div>
    </div>
  );
}
