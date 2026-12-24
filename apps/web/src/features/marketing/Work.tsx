import { useState } from "react";
import { Check, CheckCircle2, ChevronRight, Circle, CircleHalf, Clock, Hourglass, Pencil, Prohibit, ShieldCheck } from "@/components/icons";
import { marketingCampaignPath, unitsText, workState, workTitle, type Activity, type Campaign, type State, type Step, type Work } from "@jewelos/core/marketing";
import { moveStep, readCampaign, removeMarketing, saveMarketing } from "@jewelos/data/marketing/api";
import { Button, Notice } from "@/components/ui";
import { Drawer, Pill } from "@/features/customers/crmUi";
import { cn } from "@/lib/utils";
import { ItemDrawer, ItemForm } from "./Item";
import { Ask, DateInput, FormDrawer, Loaded, Mini, PersonPick, StatePill, Text, Two, day, longDay, useLoad, useMarket, useRun, type Question } from "./kit";

const ICONS = { done: CheckCircle2, late: Clock, blocked: Prohibit, going: CircleHalf, waiting: Hourglass, open: Circle } as const;
/** The state of a line as a small sign: never by colour alone. */
export function StateIcon({ work, className }: { work: Work; className?: string }) {
  const Icon = ICONS[work.is_done ? "done" : work.has_problem ? "blocked" : work.is_late ? "late" : work.started ? "going" : work.held || work.what === "plan" ? "waiting" : "open"];
  return <Icon aria-hidden className={cn("size-3.5 shrink-0", className)} />;
}

/** One tick for one simple task. What must be confirmed opens first, so that nobody confirms it in passing. */
function Tick({ work }: { work: Work }) {
  const { busy, run } = useRun();
  return <button aria-checked={work.is_done} aria-label={work.title} className="grid size-11 shrink-0 place-items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-40" disabled={!work.can_do || busy} onClick={() => void run(() => moveStep(work, work.is_done ? "open" : "done"))} role="checkbox" type="button"><span className={cn("grid size-6 place-items-center rounded-md border-2", work.is_done ? "border-success bg-success text-task-bg" : "border-task-text-muted")}>{work.is_done ? <Check className="size-4" /> : null}</span></button>;
}

/** One line of work, the same in the campaign, in My work and in the calendar. */
export function WorkRow({ work, onOpen, inCampaign = false }: { work: Work; onOpen: (work: Work) => void; inCampaign?: boolean }) {
  const { agency, person, store, start } = useMarket();
  const who = work.owner_id === start.me ? "You" : person(work.owner_id);
  const place = work.branch_id && store(work.branch_id) !== work.title ? store(work.branch_id) : work.place && work.place !== work.title ? work.place : "";
  const under = [inCampaign ? "" : work.campaign, work.what === "step" && !inCampaign ? work.activity : "", place, work.what !== "step" && work.agency_id && !inCampaign ? agency(work.agency_id) : "", who].filter(Boolean).join(" · ");
  const units = work.units.length ? unitsText(work.units) : "";
  const tick = work.what === "step" && work.level === "task" && !work.skipped;
  const state = workState(work);
  return (
    <div className="flex min-h-14 items-center gap-1.5">
      {tick ? <Tick work={work} /> : work.what === "step" ? <span className="grid size-11 shrink-0 place-items-center"><ShieldCheck aria-hidden className={cn("size-6", work.is_done ? "text-success" : "text-gold-secondary")} /></span> : null}
      <button className={cn("flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg py-2 text-left hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", work.what !== "step" && "pl-1")} onClick={() => onOpen(work)} type="button">
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-semibold">{inCampaign && work.what === "item" ? work.title : workTitle(work)}</span>
          {units ? <span className="block text-[13px] font-medium">{units}</span> : null}
          <span className="block text-[13px] text-task-text-muted">{under}</span>
          {work.has_problem ? <span className="block text-[13px] text-danger">{work.problem}</span> : work.held && !work.is_done ? <span className="block text-[13px]">Waiting for: {work.held}{work.held_by ? ` (${work.held_by === start.me ? "you" : person(work.held_by)})` : ""}</span> : null}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 text-[13px] text-task-text-muted"><StatePill state={state} /><span>{work.is_done ? day(work.done_on) : work.due_on ? `By ${day(work.due_on)}` : "No date"}</span></span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-task-text-muted" />
      </button>
    </div>
  );
}
export function WorkList({ rows, onOpen, inCampaign = false }: { rows: readonly Work[]; onOpen: (work: Work) => void; inCampaign?: boolean }) {
  return <ul>{rows.map((work) => <li className="border-b border-task-border last:border-b-0" key={work.id}><WorkRow inCampaign={inCampaign} onOpen={onOpen} work={work} /></li>)}</ul>;
}

/** Opens exactly the right form for a line, over the page the person is on. */
export function WorkEditor({ work, campaign, onClose }: { work: Work; campaign?: Campaign | undefined; onClose: () => void }) {
  return campaign ? <Editor campaign={campaign} onClose={onClose} work={work} /> : <LoadedEditor onClose={onClose} work={work} />;
}
function LoadedEditor({ work, onClose }: { work: Work; onClose: () => void }) {
  const state = useLoad(() => readCampaign(work.campaign_id), [work.campaign_id]);
  return state.data ? <Editor campaign={state.data} onClose={onClose} work={work} /> : <Drawer onClose={onClose} title={workTitle(work)} width="lg"><Loaded state={state}>{() => null}</Loaded></Drawer>;
}
function Editor({ work, campaign, onClose }: { work: Work; campaign: Campaign; onClose: () => void }) {
  const activity = campaign.activities.find((row) => row.id === work.activity_id);
  if (work.what === "item") {
    const item = activity?.items.find((row) => row.id === work.id);
    return activity && item ? <ItemDrawer activity={activity} campaign={campaign} item={item} onClose={onClose} /> : <Gone onClose={onClose} work={work} />;
  }
  if (work.what === "plan") return activity && !activity.items.length && activity.can_edit ? <ItemForm activity={activity} campaign={campaign} onClose={onClose} /> : <Gone onClose={onClose} work={work} />;
  const step = activity?.steps.find((row) => row.id === work.id);
  return activity && step ? <StepDrawer activity={activity} campaign={campaign} onClose={onClose} step={step} /> : <Gone onClose={onClose} work={work} />;
}
function Gone({ work, onClose }: { work: Work; onClose: () => void }) {
  const { go, person } = useMarket();
  return <Drawer onClose={onClose} title={workTitle(work)}><p className="text-sm">{work.what === "plan" ? `${person(work.owner_id)} adds this plan.` : "This is no longer open here."}</p>{work.can_open ? <Button className="mt-4" onClick={() => go(marketingCampaignPath(work.campaign_id))} variant="secondary">Open the campaign</Button> : null}</Drawer>;
}

/** A checklist entry: what it is, whose it is, and the one button that settles it. */
function StepDrawer({ campaign, activity, step, onClose }: { campaign: Campaign; activity: Activity; step: Step; onClose: () => void }) {
  const { person } = useMarket();
  const { busy, run } = useRun();
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [ask, setAsk] = useState<Question | null>(null);
  const settled = step.done || step.skipped; const must = step.level === "must";
  const state: State = step.done ? { text: "Done", tone: "success" } : step.skipped ? { text: "Not needed", tone: "muted" } : step.late ? { text: "Late", tone: "danger" } : { text: "Open", tone: "neutral" };
  const move = (action: "done" | "open") => void run(() => moveStep(step, action, note || null), action === "done" ? must ? "Confirmed" : "Done" : "Open again").then((ok) => { if (ok) onClose(); });
  if (editing) return <StepForm activity={activity} onClose={() => setEditing(false)} step={step} />;
  return (
    <Drawer description={`${activity.name} · ${campaign.name}`} footer={!step.can_do || campaign.closed ? undefined : settled ? <Button disabled={busy} onClick={() => move("open")} variant="secondary">Open again</Button> : <Button disabled={busy} onClick={() => move("done")}>{must ? "I confirm this" : "Mark as done"}</Button>} onClose={onClose} title={step.title} width="lg">
      <div className="space-y-5 pb-4">
        <div className="flex flex-wrap items-center gap-2"><StatePill state={state} />{must ? <Pill icon={<ShieldCheck />} tone="gold">Must be confirmed</Pill> : null}{activity.can_edit && !settled && !campaign.closed ? <span className="ml-auto"><Mini onClick={() => setEditing(true)}><Pencil className="size-4" />Change</Mini></span> : null}</div>
        {must && !settled ? <Notice>A photo or a number does not show this. Confirm it only when you have seen it yourself.</Notice> : null}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm"><div><dt className="text-[13px] text-task-text-muted">Person in charge</dt><dd className="font-medium">{person(step.owner_id)}</dd></div><div><dt className="text-[13px] text-task-text-muted">{settled ? "Done on" : "By when"}</dt><dd className="font-medium">{longDay(settled ? step.done_on : step.due_on)}</dd></div></dl>
        {step.auto_done ? <p className="text-sm">Recorded by itself: everything it asks for is already in the campaign.</p> : null}
        {step.outcome_note ? <p className="whitespace-pre-line text-sm">{step.outcome_note}</p> : null}
        {!settled && step.can_do && !campaign.closed ? <Text label={must ? "Number, date or who gave it, if any" : "Note, if any"} onChange={setNote} value={note} /> : null}
        {!settled && activity.can_edit && !campaign.closed ? <div className="border-t border-task-border pt-2"><Mini onClick={() => setAsk({ title: `Is "${step.title}" not needed?`, label: "Why not?", confirm: "Not needed", done: "Saved", run: (text) => moveStep(step, "skip", text), after: onClose })}>This is not needed</Mini></div> : null}
      </div>
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </Drawer>
  );
}
export function StepForm({ activity, step, onClose }: { activity: Activity; step: Step | null; onClose: () => void }) {
  const { busy, run } = useRun();
  const [title, setTitle] = useState(step?.title ?? "");
  const [owner, setOwner] = useState(step?.owner_id ?? activity.owner_id);
  const [due, setDue] = useState(step?.due_on ?? activity.due_on ?? "");
  const save = () => void run(() => saveMarketing("step", step, { ...(step ? {} : { activity_id: activity.id }), title, owner_id: owner, due_on: due || null }), step ? "Saved" : "Task added").then((ok) => { if (ok) onClose(); });
  return (
    <FormDrawer busy={busy} left={step ? <Mini danger onClick={() => void run(() => removeMarketing("step", step.id), "Removed").then((ok) => { if (ok) onClose(); })}>Remove</Mini> : null} onClose={onClose} onSave={save} title={step ? "Change task" : `New task for ${activity.name}`}>
      <Text label="What has to be done" onChange={setTitle} required value={title} />
      <Two><PersonPick label="Who will do it" onChange={setOwner} value={owner} /><DateInput label="By when" onChange={setDue} required value={due} /></Two>
    </FormDrawer>
  );
}
