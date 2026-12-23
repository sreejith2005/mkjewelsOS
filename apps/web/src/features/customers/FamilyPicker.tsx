import { useState } from "react";
import { Users } from "@/components/icons";
import {
  CUSTOMER_FAMILY_RELATION_LABELS, CUSTOMER_FAMILY_RELATIONS, familyPhrase, type CustomerFamilyDetails, type CustomerFamilyRelation,
} from "@jewelos/core";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";

/** The relations most cases need, one press each; the rest sit in "More relations". */
const COMMON: readonly CustomerFamilyRelation[] = ["unknown", "husband", "wife", "father", "mother", "son", "daughter", "brother", "sister"];
const MORE = CUSTOMER_FAMILY_RELATIONS.filter((relation) => !COMMON.includes(relation));

/**
 * "Family member": which relation (or "Relation not known") and whether the person is sure
 * (migration 0571). Used by every Review duplicates list and on the customer page.
 * other / of: the two people the relation joins, read as "<other> is <of>'s <relation>".
 */
export function FamilyPicker({ other, of, count, initial, busy, saveLabel, onSave, onCancel, className }: {
  other: string; of: string; count?: number; initial?: CustomerFamilyDetails | null; busy?: boolean; saveLabel?: string;
  onSave: (details: CustomerFamilyDetails) => void; onCancel: () => void; className?: string;
}) {
  const [relation, setRelation] = useState<CustomerFamilyRelation>(initial?.relation ?? "unknown");
  const [sure, setSure] = useState(initial?.sure ?? true);
  const many = count !== undefined && count > 1;
  return (
    <section aria-label="Family member" className={cn("rounded-xl border border-gold/50 bg-gold/5 p-3", className)}>
      <h3 className="flex items-center gap-2 text-sm font-semibold text-task-text">
        <Users aria-hidden className="h-4 w-4 text-gold-secondary" />
        {many ? `Family member, for ${count} cases: how are they related?` : "Family member: how are they related?"}
      </h3>
      <p className="mt-0.5 text-xs text-task-text-muted" aria-live="polite">
        {many ? (relation === "unknown" ? "Same family, relation not known." : `The second person is the first one's ${CUSTOMER_FAMILY_RELATION_LABELS[relation].toLowerCase()}${sure ? "" : " (not sure)"}.`)
          : familyPhrase(other, of, relation, relation === "unknown" ? null : sure)}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Relation">
        {COMMON.map((key) => (
          <button aria-checked={relation === key} className={cn(
            "min-h-9 rounded-lg border px-2.5 text-[13px] font-semibold",
            relation === key ? "border-gold bg-gold/15 text-task-text" : "border-task-border text-task-text-muted hover:text-task-text",
          )} disabled={busy} key={key} onClick={() => setRelation(key)} role="radio" type="button">
            {key === "unknown" ? "Not known" : CUSTOMER_FAMILY_RELATION_LABELS[key]}
          </button>
        ))}
        <select aria-label="More relations" className={cn(
          "min-h-9 rounded-lg border bg-task-bg px-2 text-[13px] font-semibold",
          MORE.includes(relation) ? "border-gold text-task-text" : "border-task-border text-task-text-muted",
        )} disabled={busy} onChange={(event) => { if (event.target.value) setRelation(event.target.value as CustomerFamilyRelation); }}
          value={MORE.includes(relation) ? relation : ""}>
          <option value="">More relations…</option>
          {MORE.map((key) => <option key={key} value={key}>{CUSTOMER_FAMILY_RELATION_LABELS[key]}</option>)}
        </select>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {relation !== "unknown" ? (
          <div aria-label="How sure" className="inline-flex rounded-lg border border-task-border p-0.5" role="radiogroup">
            {([[true, "Sure"], [false, "Not sure"]] as const).map(([value, label]) => (
              <button aria-checked={sure === value} className={cn("min-h-8 rounded-md px-3 text-[13px] font-semibold", sure === value ? "bg-task-muted text-task-text" : "text-task-text-muted hover:text-task-text")}
                disabled={busy} key={label} onClick={() => setSure(value)} role="radio" type="button">{label}</button>
            ))}
          </div>
        ) : null}
        <span className="flex-1" />
        <Button className="min-h-9" disabled={busy} onClick={() => onSave({ relation, sure: relation === "unknown" ? true : sure })}>{busy ? "Saving…" : saveLabel ?? "Save as family"}</Button>
        <Button className="min-h-9" disabled={busy} onClick={onCancel} variant="ghost">Cancel</Button>
      </div>
    </section>
  );
}
