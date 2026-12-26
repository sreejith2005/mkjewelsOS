import { useMemo, useState } from "react";
import { FileUp, Pencil, Sparkles } from "@/components/icons";
import {
  buildSheetStages, normalizeFormDefinition, planFmsFromSheet, sheetStepForm, sheetText, validateFmsDefinition, validateFormDefinition,
  type FmsFlowDefinition, type Json, type SheetStep, type SheetWorkflowPlan,
} from "@jewelos/core";
import { Button, Field, Modal, Notice } from "@/components/ui";
import { saveFmsDraft, type FmsData } from "./api";
import { publishQuestionnaireDraft, saveQuestionnaireDraft } from "./questionnaire";
import { readFmsSheetFile, type UploadSheet } from "./uploadFile";

export type NewWorkflowChoice = "manual" | "sheet" | "ai";

/** New workflow: build it by hand, from an FMS kept in Google Sheets, or by describing it to the AI assistant. */
export function FmsNewWorkflowDialog({ sheet, ai, onChoose, onClose }: { sheet: boolean; ai: "on" | "off" | "hidden"; onChoose: (choice: NewWorkflowChoice) => void; onClose: () => void }) {
  const option = (choice: NewWorkflowChoice, Icon: typeof Pencil, title: string, text: string, disabled = false) => <button
    className="flex min-h-20 w-full items-center gap-4 rounded-2xl border border-gold/20 bg-charcoal p-4 text-left hover:border-gold disabled:opacity-60" disabled={disabled} onClick={() => onChoose(choice)} type="button">
    <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-tint-gold text-tint-gold-ink"><Icon aria-hidden className="size-5" /></span>
    <span className="min-w-0"><span className="block font-semibold text-white">{title}</span><span className="block text-sm text-soft-grey">{text}</span></span>
  </button>;
  return <Modal onClose={onClose} title="New workflow"><div className="space-y-3">
    {option("manual", Pencil, "Manual", "Add each step yourself")}
    {sheet ? option("sheet", FileUp, "From Google Sheet", "Rebuild an FMS you keep in a sheet") : null}
    {ai === "hidden" ? null : option("ai", Sparkles, "Build with AI", ai === "on" ? "Describe the work in your own words" : "Turn on the AI assistant first", ai === "off")}
  </div></Modal>;
}

const plain = (value: string) => value.replace(/\s+/g, " ").trim().toUpperCase();
/** Employee names are kept as first and last only; a sheet may hold the full name or just the first. */
export function matchSheetPerson(name: string, users: readonly Readonly<{ id: string; employee_name: string }>[]): string {
  const wanted = plain(name); const parts = wanted.split(" ");
  if (!wanted) return "";
  const short = parts.length > 1 ? `${parts[0]} ${parts.at(-1)}` : wanted;
  const exact = users.filter((user) => [wanted, short].includes(plain(user.employee_name)));
  const found = exact.length ? exact : users.filter((user) => plain(user.employee_name).startsWith(`${wanted} `));
  return found.length === 1 ? found[0]!.id : "";
}

const workflowName = (file: string) => sheetText(file.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").replace(/^(copy of|new)\s+/i, "").split(" - ")[0]!.replace(/\s+/g, " ").trim()).slice(0, 150);

/**
 * Reads the sheet in the browser, shows the steps it found and saves them as a draft workflow. Rows are only used to
 * work out the steps: none is imported or sent anywhere.
 */
export function FmsSheetImport({ data, onClose, onCreated }: { data: FmsData; onClose: () => void; onCreated: (flowId: string) => Promise<void> }) {
  const [sheets, setSheets] = useState<readonly UploadSheet[]>([]);
  const [selected, setSelected] = useState(0);
  const [name, setName] = useState("");
  const [people, setPeople] = useState<Readonly<Record<string, string>>>({});
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  // Forms already made for this draft, so trying again after an error never makes them twice.
  const [forms] = useState(() => new Map<string, string>());
  const users = useMemo(() => data.users.filter((user) => user.working_status === "active" && user.is_login_enabled).sort((a, b) => a.employee_name.localeCompare(b.employee_name)), [data.users]);
  const read = useMemo((): { plan: SheetWorkflowPlan | null; error: string } => {
    const sheet = sheets[selected];
    if (!sheet) return { plan: null, error: "" };
    try { return { plan: planFmsFromSheet(sheet.rows.map((row) => row.map((cell) => cell instanceof Date ? cell.toISOString().slice(0, 19).replace("T", " ") : typeof cell === "string" ? cell : ""))), error: "" }; }
    catch (caught) { return { plan: null, error: caught instanceof Error ? caught.message : "This sheet could not be read." }; }
  }, [selected, sheets]);
  const { plan } = read;
  const names = plan ? [...new Set(plan.steps.flatMap((step) => step.person.kind === "name" ? [step.person.name] : []))] : [];
  const chosen = (person: string) => people[person] ?? matchSheetPerson(person, users);
  const columnName = (id: string) => plan?.uploadSchema.fields.find((field) => field.id === id)?.label ?? id;
  const personName = (step: SheetStep, index: number): string => {
    if (step.person.kind === "upload") return `From the file: ${columnName(step.person.fieldId)}`;
    if (step.person.kind === "previous" && index > 0) return personName(plan!.steps[index - 1]!, index - 1);
    const id = step.person.kind === "name" ? chosen(step.person.name) : "";
    return users.find((user) => user.id === id)?.employee_name ?? "Choose a person";
  };
  const stepName = (key: string | null) => plan?.steps.find((step) => step.key === key)?.name ?? "Closed";

  const open = async (file: File) => {
    setError(""); setSheets([]); setSelected(0); setPeople({}); forms.clear(); setLoading(true);
    try {
      const next = await readFmsSheetFile(file);
      const best = next.findIndex((sheet) => sheet.rows.slice(0, 40).some((row) => row.some((cell) => typeof cell === "string" && cell.trim().toLowerCase() === "planned")));
      setSheets(next); setSelected(Math.max(0, best)); setName(workflowName(file.name));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "This file could not be read."); }
    finally { setLoading(false); }
  };
  const create = async () => {
    if (!plan) return;
    setError("");
    try {
      for (const step of plan.steps) {
        const raw = sheetStepForm(step, name.trim());
        if (!raw || forms.has(step.key)) continue;
        setProgress(`Making the form for ${step.name}…`);
        const form = normalizeFormDefinition(raw);
        const problem = validateFormDefinition(form)[0];
        if (problem) throw new Error(`${step.name}: ${problem.message}`);
        // The same payload the Form Builder sends.
        const payload = { name: form.name, description: form.description ?? "", record_name_field_key: null, sections: form.sections ?? [], permissions: { roles: form.permissions?.roles ?? [] } } as unknown as Json;
        const id = await saveQuestionnaireDraft({ kind: "new" }, payload, form.fields.map(({ id: _id, sortOrder: _sortOrder, ...field }) => field) as unknown as Json, form.name, async () => undefined);
        await publishQuestionnaireDraft(id);
        forms.set(step.key, id);
      }
      setProgress("Saving the draft…");
      const definition: FmsFlowDefinition = {
        assignmentVersion: 2, name: name.trim(), description: "", scope: "tenant", manualTrigger: true, startMode: "data_upload", uploadSchema: plan.uploadSchema,
        stages: buildSheetStages(plan, new Map(names.map((person) => [person, chosen(person)]).filter((entry): entry is [string, string] => !!entry[1])), forms, () => crypto.randomUUID()),
      };
      const broken = validateFmsDefinition(definition).find((issue) => ["dangling_reference", "invalid_stage_key", "invalid_name"].includes(issue.code));
      if (broken) throw new Error(broken.message);
      await onCreated(await saveFmsDraft(null, definition));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The draft could not be saved."); }
    finally { setProgress(""); }
  };

  const busy = loading || !!progress;
  return <Modal onClose={busy ? () => undefined : onClose} title="Workflow from Google Sheet" wide><div className="space-y-4">
    <label className="block"><span className="label">FMS sheet (.xlsx or .csv)</span><input accept=".csv,.xlsx" className="field" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) void open(file); }} type="file" /></label>
    {!sheets.length && !loading ? <p className="text-sm text-soft-grey">In Google Sheets: File, Download, Microsoft Excel.</p> : null}
    {loading ? <p className="text-sm text-soft-grey" role="status">Reading the sheet…</p> : null}
    {sheets.length > 1 ? <Field label="Sheet"><select className="field" disabled={busy} onChange={(event) => { setSelected(Number(event.target.value)); setPeople({}); forms.clear(); }} value={selected}>{sheets.map((sheet, index) => <option key={sheet.name} value={index}>{sheet.name}</option>)}</select></Field> : null}
    {error || read.error ? <Notice tone="danger">{error || read.error}</Notice> : null}
    {plan ? <>
      <Field label="Workflow name"><input className="field" disabled={busy} maxLength={150} onChange={(event) => setName(event.target.value)} value={name} /></Field>
      {names.length ? <section className="space-y-2"><h3 className="text-sm font-semibold text-white">People</h3><div className="grid gap-3 sm:grid-cols-2">{names.map((person) => <Field key={person} label={person || "First step"}><select className="field" disabled={busy} onChange={(event) => setPeople((current) => ({ ...current, [person]: event.target.value }))} value={chosen(person)}><option value="">Choose a person</option>{users.map((user) => <option key={user.id} value={user.id}>{user.employee_name}</option>)}</select></Field>)}</div></section> : null}
      <section className="space-y-2"><h3 className="text-sm font-semibold text-white">{plan.steps.length} steps</h3>
        <ol className="space-y-2">{plan.steps.map((step, index) => <li className="rounded-xl border border-gold/15 p-3 text-sm" key={step.key}>
          <p className="font-semibold text-white">{step.number}. {step.name}</p>
          <p className="text-soft-grey">{[personName(step, index), step.tatDays ? `${step.tatDays} day${step.tatDays === 1 ? "" : "s"}` : "No due date", step.questions.length ? `${step.questions.length} question${step.questions.length === 1 ? "" : "s"}` : "", step.requiresUpload ? "File needed" : ""].filter(Boolean).join(" · ")}</p>
          <ul className="mt-1 text-soft-grey">{step.routes.map((route) => <li key={route.to + route.label}>{route.label} → {stepName(route.to)}{step.together.includes(route.to) ? `, with ${stepName(step.next)}` : ""}</li>)}<li>{step.routes.length ? "Otherwise" : "Then"} → {plan.steps.some((item) => item.together.includes(step.key)) ? "nothing more" : stepName(step.next)}</li></ul>
        </li>)}</ol></section>
      {plan.uploadSchema.statusMoves?.length ? <section className="space-y-1 text-sm"><h3 className="font-semibold text-white">Status in the file</h3><ul className="text-soft-grey">{plan.uploadSchema.statusMoves.filter((move) => move.to).map((move) => <li key={move.id}>{move.values.join(" or ")} → {stepName(move.to ?? null)}</li>)}</ul></section> : null}
      {plan.notes.length ? <section className="space-y-1 text-sm"><h3 className="font-semibold text-white">To check</h3><ul className="list-disc space-y-1 pl-5 text-soft-grey">{plan.notes.map((note) => <li key={note}>{note}</li>)}</ul></section> : null}
      {progress ? <p className="text-sm text-soft-grey" role="status">{progress}</p> : null}
      <div className="flex justify-end gap-2"><Button disabled={busy} onClick={onClose} variant="ghost">Cancel</Button><Button disabled={busy || !name.trim()} onClick={() => void create()}>Create draft</Button></div>
    </> : null}
  </div></Modal>;
}
