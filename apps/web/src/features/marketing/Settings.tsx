import { useState } from "react";
import { Plus, X } from "@/components/icons";
import type { Kind, KindStep, Side, Stage, StepLevel } from "@jewelos/core/marketing";
import { saveMarketing } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { CrmPageHeader, Panel, Pill } from "@/features/customers/crmUi";
import { SIDES } from "./Campaigns";
import { FormDrawer, Mini, Text, Two, useMarket, useRun } from "./kit";

/** The activities people can choose, with the tasks that come ready with each, and the daily reminder. */
export function Settings() {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [form, setForm] = useState<Kind | Side | null>(null);
  return (
    <>
      <CrmPageHeader title="Marketing settings" />
      <div className="space-y-6">
        <label className="flex min-h-11 items-center gap-2.5 text-sm font-semibold"><input checked={start.reminders ?? false} className="size-5 accent-gold" disabled={busy} onChange={(event) => { const on = event.target.checked; void run(() => saveMarketing("reminders", null, { on }), on ? "Reminders are on" : "Reminders are off"); }} type="checkbox" />Remind everyone once a day about work that is late or due</label>
        {SIDES.map(([side, title]) => <Panel action={<Mini label={`Add activity to ${title}`} onClick={() => setForm(side)}><Plus className="size-4" />Add activity</Mini>} key={side} title={title}><ul>{start.kinds.filter((kind) => kind.side === side).map((kind) => <li className="flex min-h-14 items-center gap-2 border-b border-task-border py-1.5 last:border-b-0" key={kind.id}><button className="min-h-11 min-w-0 flex-1 text-left text-sm font-semibold underline-offset-2 hover:underline" onClick={() => setForm(kind)} type="button">{kind.name}<span className="block text-[13px] font-normal text-task-text-muted">{[kind.outputs.join(", "), kind.steps.some((step) => step.level !== "tip") ? `${kind.steps.filter((step) => step.level !== "tip").length} ready tasks` : ""].filter(Boolean).join(" · ") || "No ready tasks"}</span></button>{kind.is_active ? null : <Pill tone="muted">Hidden</Pill>}</li>)}</ul></Panel>)}
      </div>
      {form ? <KindForm onClose={() => setForm(null)} row={typeof form === "string" ? null : form} side={typeof form === "string" ? form : form.side} /> : null}
    </>
  );
}
const FROM: readonly (readonly [KindStep["from"], string])[] = [["start", "the first day"], ["key", "the main day"], ["end", "the last day"]];
const LEVELS: readonly (readonly [StepLevel, string])[] = [["task", "A task to do"], ["must", "Must be confirmed"], ["tip", "Only a tip"]];
const STAGES: readonly (readonly [Stage | "", string])[] = [["", "Part of the campaign: by its day"], ["ready", "Before it starts"], ["run", "While it runs"], ["close", "After it"]];
type Line = Readonly<{ level: StepLevel; stage: Stage | ""; old: KindStep | null; title: string; from: KindStep["from"]; days: string; before: boolean }>;
function KindForm({ row, side, onClose }: { row: Kind | null; side: Side; onClose: () => void }) {
  const { busy, run } = useRun();
  const [name, setName] = useState(row?.name ?? "");
  const [word, setWord] = useState(row?.item_word ?? "Work");
  const [outputs, setOutputs] = useState((row?.outputs ?? []).join("\n"));
  const [flags, setFlags] = useState({ per_store: row?.per_store ?? false, asks_place: row?.asks_place ?? false, asks_visitors: row?.asks_visitors ?? false, is_active: row?.is_active ?? true });
  const [steps, setSteps] = useState<readonly Line[]>((row?.steps ?? []).map((step) => ({ level: step.level ?? "task", stage: step.stage === "plan" ? "ready" : step.stage ?? "", old: step, title: step.title, from: step.from, days: String(Math.abs(step.days)), before: step.days <= 0 })));
  const set = (index: number, next: Partial<Line>) => setSteps((old) => old.map((step, at) => at === index ? { ...step, ...next } : step));
  const { is_active, ...rest } = flags;
  const save = () => void run(() => saveMarketing("kind", row, { name, item_word: word, ...rest, outputs: outputs.split("\n").map((text) => text.trim()).filter(Boolean), steps: steps.filter((step) => step.title.trim()).map((step) => ({ ...(step.old?.code ? { code: step.old.code } : {}), ...(step.old?.replaces ? { replaces: step.old.replaces } : {}), ...(step.stage ? { stage: step.stage } : {}), ...(step.level === "task" ? {} : { level: step.level }), title: step.title.trim(), from: step.from, days: (Math.round(Number(step.days)) || 0) * (step.before ? -1 : 1) })), ...(row ? { is_active } : { side }) }), "Saved").then((ok) => { if (ok) onClose(); });
  const flag = (key: keyof typeof flags, text: string) => <label className="flex min-h-11 items-center gap-2.5 text-sm"><input checked={flags[key]} className="size-5 accent-gold" onChange={(event) => setFlags((old) => ({ ...old, [key]: event.target.checked }))} type="checkbox" />{text}</label>;
  return (
    <FormDrawer busy={busy} onClose={onClose} onSave={save} title={row ? "Change activity list" : side === "online" ? "New online activity" : "New offline activity"}>
      <Two><Text label="Name" onChange={setName} required value={name} /><Text label="One of these is called" onChange={setWord} placeholder="Influencer, Location, Store" required value={word} /></Two>
      <Text label="What do we usually get? One on each line" long onChange={setOutputs} placeholder={"Videos\nReels"} value={outputs} />
      <div>{flag("per_store", "Add one line for every store")}{flag("asks_place", "Ask for the place or address")}{flag("asks_visitors", "Ask how many visitors are expected")}{row ? flag("is_active", "Show in the list") : null}</div>
      <fieldset><legend className="label">Ready tasks</legend>
        <p className="mb-2 text-[13px] text-task-text-muted">For new campaigns. Campaigns that exist keep theirs.</p>
        <ul className="space-y-3">{steps.map((step, index) => <li className="space-y-2 rounded-xl border border-task-border p-2.5" key={index}>
          <div className="flex gap-2"><input aria-label="Task" className="field min-w-0 flex-1" onChange={(event) => set(index, { title: event.target.value })} value={step.title} /><Button aria-label={`Remove ${step.title || "this task"}`} className="size-11 p-0" onClick={() => setSteps((old) => old.filter((_, at) => at !== index))} type="button" variant="ghost"><X className="size-4" /></Button></div>
          <div className="flex flex-wrap items-center gap-2 text-sm"><select aria-label="What it is" className="field w-auto" onChange={(event) => set(index, { level: event.target.value as StepLevel })} value={step.level}>{LEVELS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>{step.level === "tip" ? null : <select aria-label="Part of the campaign" className="field w-auto" onChange={(event) => set(index, { stage: event.target.value as Stage | "" })} value={step.stage}>{STAGES.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>}</div>
          {step.level === "tip" ? null : <div className="flex flex-wrap items-center gap-2 text-sm"><input aria-label="Days" className="field w-20 text-center" inputMode="numeric" min={0} onChange={(event) => set(index, { days: event.target.value })} type="number" value={step.days} /><select aria-label="Before or after" className="field w-auto" onChange={(event) => set(index, { before: event.target.value === "before" })} value={step.before ? "before" : "after"}><option value="before">days before</option><option value="after">days after</option></select><select aria-label="Which day" className="field w-auto" onChange={(event) => set(index, { from: event.target.value as KindStep["from"] })} value={step.from}>{FROM.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></div>}</li>)}</ul>
        <Mini onClick={() => setSteps((old) => [...old, { level: "task", stage: "", old: null, title: "", from: "start", days: "1", before: true }])}><Plus className="size-4" />Add a task</Mini>
      </fieldset>
    </FormDrawer>
  );
}
