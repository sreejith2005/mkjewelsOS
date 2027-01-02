import { useState } from "react";
import { fmsStageFormDefinition, fmsTriggerSource, type FmsFlowDefinition, type FmsStageDefinition, type FmsTestStepInput, type FmsTestVisit, type FormAnswers } from "@jewelos/core";
import type { FmsTestForms } from "@jewelos/data/fms/testRuns";
import { Button, Field, Notice } from "@/components/ui";
import { FormRenderer } from "@/features/forms/FormRenderer";
import { cn } from "@/lib/utils";
import type { FmsData } from "../api";
import { fmsTriggerFields } from "../FmsStartTriggerPanel";

export const TestFormBadge = () => <p className="rounded-lg bg-tint-gold px-3 py-1.5 text-xs font-semibold text-tint-gold-ink">Test form — no live submission</p>;
export const fmsTestPeople = (data: FmsData) => data.users.filter((user) => user.is_login_enabled && !["inactive", "resigned"].includes(user.working_status));

export function PersonSelect({ label, value, onChange, data, suggested = [], empty }: { label: string; value: string; onChange: (id: string) => void; data: FmsData; suggested?: readonly Readonly<{ id: string; name: string }>[] | undefined; empty?: string | undefined }) {
  const first = new Set(suggested.map((person) => person.id));
  return <Field label={label}><select className="field" onChange={(event) => onChange(event.target.value)} value={value}>
    {empty === undefined ? null : <option value="">{empty}</option>}
    {suggested.length ? <optgroup label="Assigned">{suggested.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</optgroup> : null}
    <optgroup label="Other employees">{fmsTestPeople(data).filter((user) => !first.has(user.id)).map((user) => <option key={user.id} value={user.id}>{user.employee_name}</option>)}</optgroup>
  </select></Field>;
}

type StepProps = Readonly<{
  stage: FmsStageDefinition; visit: FmsTestVisit | null; forms: FmsTestForms | null; data: FmsData; busy: boolean; initial?: FmsTestStepInput | null | undefined;
  /** Saves the input for a later run instead of doing the step now. */
  preparing?: boolean | undefined; onSubmit: (input: FmsTestStepInput) => Promise<boolean>;
}>;

/** A step as its employee would do it: the same form, checklist, decision and remark, kept in the test. */
export function FmsTestStep({ stage, visit, forms, data, busy, initial, preparing = false, onSubmit }: StepProps) {
  const open = visit?.doers?.filter((person) => person.status !== "completed") ?? visit?.people ?? [];
  const [actorId, setActorId] = useState(initial?.actorId ?? open[0]?.id ?? "");
  const [outcome, setOutcome] = useState(initial?.outcome ?? "");
  const [remark, setRemark] = useState(initial?.remark ?? "");
  const [checklist, setChecklist] = useState<Readonly<Record<string, boolean>>>(initial?.checklist ?? {});
  const [evidence, setEvidence] = useState(initial?.evidence ?? false);
  const linked = stage.formTemplateId ? forms?.forms[stage.formTemplateId] : undefined;
  const form = linked ? fmsStageFormDefinition(stage, linked) : undefined;
  const needsForm = !!stage.formTemplateId && !visit?.formSaved;
  const optionalForm = needsForm && stage.sla.completionFormRequired === false;
  const [showForm, setShowForm] = useState(!optionalForm || !!initial?.answers);
  const decisions = stage.type === "approval" || (stage.sla.decisionMode ?? "normal") === "normal" ? [] : stage.sla.decisionOptions?.length ? stage.sla.decisionOptions : [{ key: "yes", label: "Yes" }, { key: "no", label: "No" }];
  const base = (): FmsTestStepInput => ({ ...(actorId ? { actorId } : {}), ...(outcome ? { outcome } : {}), ...(remark.trim() ? { remark } : {}), ...(Object.values(checklist).some(Boolean) ? { checklist } : {}), ...(evidence ? { evidence: true } : {}) });
  const withForm = needsForm && showForm;
  return <div className="space-y-4">
    <PersonSelect data={data} empty={preparing ? "The assigned employee" : undefined} label="Test as employee" onChange={setActorId} suggested={open} value={actorId} />
    {stage.sla.taskDisplay?.instructions ? <p className="text-sm text-champagne">{stage.sla.taskDisplay.instructions}</p> : null}
    {stage.checklist.length ? <fieldset className="space-y-1"><legend className="label">Checklist</legend>{stage.checklist.map((item) => { const done = visit?.checklist?.find((saved) => saved.key === item.key)?.done ?? false;
      return <label className="flex min-h-11 items-center gap-2 text-sm text-white" key={item.key}><input checked={done || (checklist[item.key] ?? false)} className="size-4 accent-gold" disabled={done} onChange={(event) => setChecklist((current) => ({ ...current, [item.key]: event.target.checked }))} type="checkbox" />{item.label}{item.required ? " *" : ""}</label>; })}</fieldset> : null}
    {decisions.length ? <fieldset className="space-y-2"><legend className="label">Decision *</legend><div className="grid gap-2 sm:grid-cols-2">{decisions.map((option) => <button aria-pressed={outcome === option.key} className={cn("min-h-11 rounded-xl border px-3 text-sm font-semibold", outcome === option.key ? "border-gold bg-gold text-on-gold" : "border-gold/30 text-champagne hover:border-gold")} key={option.key} onClick={() => setOutcome(option.key)} type="button">{option.label}</button>)}</div></fieldset> : null}
    {stage.requiresRemark || stage.type === "approval" ? <Field label={stage.requiresRemark ? "Remark *" : "Remark"}><textarea className="field" maxLength={4000} onChange={(event) => setRemark(event.target.value)} value={remark} /></Field> : null}
    {stage.requiresUpload ? <label className="flex min-h-11 items-center gap-2 text-sm text-white"><input checked={evidence || !!visit?.evidence} className="size-4 accent-gold" disabled={!!visit?.evidence} onChange={(event) => setEvidence(event.target.checked)} type="checkbox" />Attach stand-in evidence *</label> : null}
    {withForm ? !forms ? <Notice>Loading the form…</Notice> : !form ? <Notice tone="danger">The form linked to this step, or its section, is not available.</Notice> : <><TestFormBadge /><FormRenderer definition={form} dynamicOptions={forms.options} initialAnswers={initial?.answers ?? {}} onSubmit={(answers) => onSubmit({ ...base(), answers })} submitLabel={preparing ? "Keep this input" : busy ? "Working…" : "Submit test form"} testing /></>
      : stage.type === "approval" && !preparing ? <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void onSubmit({ ...base(), decision: "approved" })}>Approve</Button>
          {stage.canReject ? <Button disabled={busy} onClick={() => void onSubmit({ ...base(), decision: "rejected" })} variant="danger">Reject</Button> : null}
          {stage.canRequestRevision ? <Button disabled={busy} onClick={() => void onSubmit({ ...base(), decision: "revision_requested" })} variant="secondary">Request revision</Button> : null}
        </div>
      : stage.type === "approval" ? <div className="flex flex-wrap gap-2">{[["approved", "Keep: approve"], ["rejected", "Keep: reject"], ["revision_requested", "Keep: request revision"]].map(([decision, label]) => <Button key={decision} onClick={() => void onSubmit({ ...base(), decision })} variant="secondary">{label}</Button>)}</div>
      : <Button disabled={busy} onClick={() => void onSubmit(base())}>{preparing ? "Keep this input" : "Mark as done"}</Button>}
    {optionalForm && !showForm ? <Button onClick={() => setShowForm(true)} variant="secondary">Fill the form (optional)</Button> : null}
  </div>;
}

/** How the run starts, in the workflow's own start mode. */
export function FmsTestStart({ definition, forms, data, busy, initial, onStart, preparing = false }: { definition: FmsFlowDefinition; forms: FmsTestForms | null; data: FmsData; busy: boolean; initial?: FmsTestStepInput | undefined; onStart: (input: FmsTestStepInput) => Promise<boolean>; preparing?: boolean }) {
  const mode = definition.startMode ?? "form"; const first = definition.stages[0];
  const [values, setValues] = useState<Readonly<Record<string, string>>>(() => Object.fromEntries(Object.entries(initial?.row ?? initial?.event ?? {}).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value ?? "")])));
  const [title, setTitle] = useState(initial?.title ?? definition.name);
  const label = preparing ? "Keep this input" : "Start test";
  if (mode === "form") {
    const linked = first?.formTemplateId ? forms?.forms[first.formTemplateId] : undefined;
    if (!first?.formTemplateId) return <Notice tone="danger">The first step has no linked form, so this workflow cannot start yet.</Notice>;
    if (!forms) return <Notice>Loading the form…</Notice>;
    if (!linked) return <Notice tone="danger">The starting form is not available to your account.</Notice>;
    return <div className="space-y-3"><TestFormBadge /><FormRenderer definition={linked} dynamicOptions={forms.options} initialAnswers={initial?.answers ?? {}} onSubmit={(answers: FormAnswers) => onStart({ answers })} submitLabel={busy ? "Working…" : preparing ? label : "Submit test form"} testing /></div>;
  }
  if (mode === "manual") return <div className="space-y-3"><Field label="Title"><input className="field" maxLength={200} onChange={(event) => setTitle(event.target.value)} value={title} /></Field><Button disabled={busy} onClick={() => void onStart({ title })}>{label}</Button></div>;
  const set = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const filled = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ""));
  if (mode === "data_upload") return <div className="space-y-3">
    {definition.uploadSchema?.fields.map((field) => <Field key={field.id} label={`${field.label}${field.unique ? " (key)" : ""}${field.required || field.unique ? " *" : ""}`}><input className="field" onChange={(event) => set(field.id, event.target.value)} type={field.type === "date" ? "date" : "text"} value={values[field.id] ?? ""} /></Field>)}
    <Button disabled={busy} onClick={() => void onStart({ row: filled })}>{label}</Button>
  </div>;
  const fields = fmsTriggerFields(definition.startTrigger, data);
  const typed = () => Object.fromEntries(Object.entries(filled).map(([key, value]) => { const type = fields.find((field) => field.key === key)?.type; return [key, type === "number" ? Number(value) : type === "boolean" ? value === "true" : type === "multi_choice" ? value.split(",").map((item) => item.trim()).filter(Boolean) : value]; }));
  return <div className="space-y-3">
    <p className="text-sm font-semibold text-white">Sample entry{definition.startTrigger ? ` · ${fmsTriggerSource(definition.startTrigger.source.type)?.label ?? ""}` : ""}</p>
    {fields.map((field) => ({ ...field, options: field.type === "branch" ? data.branches.map((branch) => ({ value: branch.id, label: branch.name })) : field.type === "user" ? fmsTestPeople(data).map((user) => ({ value: user.id, label: user.employee_name })) : field.options })).map((field) => <Field key={field.key} label={field.label}>{field.options?.length && field.type !== "multi_choice" ? <select className="field" onChange={(event) => set(field.key, event.target.value)} value={values[field.key] ?? ""}><option value="">No answer</option>{field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
      : field.type === "boolean" ? <select className="field" onChange={(event) => set(field.key, event.target.value)} value={values[field.key] ?? ""}><option value="">No answer</option><option value="true">Yes</option><option value="false">No</option></select>
      : <input className="field" onChange={(event) => set(field.key, event.target.value)} type={field.type === "date" ? "date" : field.type === "number" ? "number" : "text"} value={values[field.key] ?? ""} />}</Field>)}
    <Button disabled={busy} onClick={() => void onStart({ event: typed() })}>{label}</Button>
  </div>;
}
