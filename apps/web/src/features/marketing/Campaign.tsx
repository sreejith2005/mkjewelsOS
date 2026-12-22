import { useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, FileSpreadsheet, Pencil, Plus, Printer } from "@/components/icons";
import { CAMPAIGN_STATE, activityState, itemState, totalOutputs, type Activity, type Campaign, type Item, type Side, type Step } from "@jewelos/core/marketing";
import { readCampaign, removeMarketing, saveMarketing, tickStep } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { BackButton, CrmPageHeader, EmptyState, Pill, Segmented } from "@/features/customers/crmUi";
import { cn } from "@/lib/utils";
import { EditCampaign, SIDES } from "./Campaigns";
import { ItemDrawer, ItemForm } from "./Item";
import { AgencyPick, Ask, DateInput, FormDrawer, Loaded, Mini, NumberInput, PersonPick, Pick, Progress, StatePill, Text, Two, day, longDay, printDocument, promised, rupees, saveExcel, toNumber, useLoad, useMarket, useRun, type Question } from "./kit";
import { CampaignReport, reportSheets } from "./Report";

type Tab = "plan" | "tasks" | "report";
export function CampaignPage({ id }: { id: string }) {
  const state = useLoad(() => readCampaign(id), [id]);
  const { go } = useMarket();
  return <><BackButton label="Campaigns" onClick={() => go("/marketing/campaigns")} /><Loaded state={state}>{(campaign) => <Page campaign={campaign} />}</Loaded></>;
}

function Page({ campaign }: { campaign: Campaign }) {
  const { start, store, person, go } = useMarket();
  const { busy, run } = useRun();
  const [tab, setTab] = useState<Tab>("plan");
  const [editing, setEditing] = useState(false);
  const [ask, setAsk] = useState<Question | null>(null);
  const report = useRef<HTMLDivElement>(null);
  const steps = campaign.activities.flatMap((activity) => activity.steps);
  const open = steps.filter((step) => !step.done).length;
  return (
    <>
      <CrmPageHeader actions={<>
        {tab === "report" ? <><Button onClick={() => printDocument(report.current, campaign.name)} variant="secondary"><Printer className="size-4" />Print or save as PDF</Button>{start.can.export ? <Button disabled={busy} onClick={() => void run(() => saveExcel("campaign", campaign.id, campaign.name, reportSheets(campaign, start)))} variant="secondary"><FileSpreadsheet className="size-4" />Excel</Button> : null}</> : null}
        {campaign.can_plan ? <Button onClick={() => setEditing(true)} variant="secondary"><Pencil className="size-4" />Change</Button> : null}
      </>} meta={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><StatePill state={CAMPAIGN_STATE[campaign.state]} /><span>{day(campaign.start)} to {longDay(campaign.end)}</span>{campaign.key_date ? <span>Main day {day(campaign.key_date)}</span> : null}<span>{campaign.branch_ids.length ? campaign.branch_ids.map(store).join(", ") : "All stores"}</span><span>{person(campaign.owner_id)}</span></span>} title={campaign.name} />
      {campaign.offer ? <p className="-mt-1 mb-4 max-w-3xl whitespace-pre-line text-sm">{campaign.offer}</p> : null}
      <Segmented className="mb-4" label="Campaign" onChange={setTab} options={[{ value: "plan", label: "Plan" }, { value: "tasks", label: "Tasks", ...(open ? { count: open } : {}) }, { value: "report", label: "Report" }]} value={tab} />
      {tab === "plan" ? <Plan campaign={campaign} /> : tab === "tasks" ? <Tasks campaign={campaign} /> : <div ref={report}><CampaignReport campaign={campaign} /></div>}
      {tab === "plan" && campaign.can_plan ? <div className="mt-8 flex flex-wrap gap-2 border-t border-task-border pt-3">
        {campaign.state === "cancelled" ? <Mini onClick={() => void run(() => saveMarketing("campaign", campaign, { cancelled: false }), "The campaign is on again")}>Start this campaign again</Mini>
          : <Mini danger onClick={() => setAsk({ title: "Cancel this campaign?", text: "Everything entered is kept. Nobody is reminded about it any more.", confirm: "Cancel the campaign", danger: true, run: () => saveMarketing("campaign", campaign, { cancelled: true }) })}>Cancel campaign</Mini>}
        <Mini danger onClick={() => setAsk({ title: "Delete this campaign?", text: "Only a campaign with no finished work, spend or results can be deleted.", confirm: "Delete", danger: true, done: "Deleted", run: async () => { await removeMarketing("campaign", campaign.id); go("/marketing/campaigns"); } })}>Delete campaign</Mini>
      </div> : null}
      {editing ? <EditCampaign campaign={campaign} onClose={() => setEditing(false)} /> : null}
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </>
  );
}

// Plan: Online and Offline, the activities in each, and under them what was promised ---------------------------------------------
function Plan({ campaign }: { campaign: Campaign }) {
  const { start } = useMarket();
  const [openItem, setOpenItem] = useState<string | null>(campaign.found);
  const [adding, setAdding] = useState<Side | null>(null);
  const spot = campaign.activities.flatMap((activity) => activity.items.map((item) => ({ activity, item }))).find(({ item }) => item.id === openItem);
  return (
    <div className="space-y-7">
      {SIDES.map(([side, title]) => { const list = campaign.activities.filter((activity) => activity.side === side); const items = list.flatMap((activity) => activity.items); return (
        <section aria-label={title} key={side}>
          <header className="mb-2.5 flex min-h-11 flex-wrap items-center gap-x-3 border-b-2 border-task-border"><h2 className="text-lg font-extrabold tracking-[-0.02em]">{title}</h2>{items.length ? <span className="text-[13px] text-task-text-muted">{items.filter((item) => item.is_done).length} of {items.length} done</span> : null}{campaign.can_plan ? <span className="ml-auto"><Mini label={`Add activity to ${title}`} onClick={() => setAdding(side)}><Plus className="size-4" />Add activity</Mini></span> : null}</header>
          {list.length ? <div className="space-y-2.5">{list.map((activity) => <ActivityCard activity={activity} campaign={campaign} defaultOpen={activity.id === campaign.found || activity.items.some((item) => item.id === campaign.found)} key={activity.id} onOpen={(item) => setOpenItem(item.id)} />)}</div> : <p className="py-2 text-sm text-task-text-muted">Nothing here yet.</p>}
        </section>); })}
      {spot ? <ItemDrawer activity={spot.activity} campaign={campaign} item={spot.item} key={spot.item.id} onClose={() => setOpenItem(null)} /> : null}
      {adding ? <ActivityForm campaign={campaign} onClose={() => setAdding(null)} side={adding} start={start.kinds} /> : null}
    </div>
  );
}

function ActivityCard({ activity, campaign, defaultOpen, onOpen }: { activity: Activity; campaign: Campaign; defaultOpen: boolean; onOpen: (item: Item) => void }) {
  const { start, agency, person } = useMarket();
  const [open, setOpen] = useState(defaultOpen);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const word = start.kinds.find((kind) => kind.id === activity.kind_id)?.item_word.toLowerCase() ?? "work";
  const done = activity.items.filter((item) => item.is_done).length;
  const totals = totalOutputs(activity.items);
  const own = activity.items.length === 1 && activity.items[0]!.id === activity.id;
  return (
    <article className="rounded-xl border border-task-border bg-task-bg">
      <button aria-expanded={open} className="flex w-full items-center gap-3 px-3.5 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => setOpen(!open)} type="button">
        <ChevronDown aria-hidden className={cn("size-5 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
        <span className="min-w-0 flex-1"><span className="block break-words font-semibold">{activity.name}</span><span className="block text-[13px] text-task-text-muted">{activity.agency_id ? agency(activity.agency_id) : "No agency"} · {person(activity.owner_id)}</span>{totals.length ? <span className="block text-[13px]">{promised(totals)}</span> : null}</span>
        <span className="flex shrink-0 flex-col items-end gap-1"><StatePill state={activityState(activity)} />{activity.items.length ? <span className="text-[13px] tabular-nums text-task-text-muted">{done} of {activity.items.length} done</span> : null}</span>
      </button>
      {open ? <div className="border-t border-task-border px-3.5 pb-2">
        {activity.note ? <p className="whitespace-pre-line pt-3 text-sm">{activity.note}</p> : null}
        {start.sees_money && (activity.budget || activity.spent) ? <p className="pt-3 text-sm">Spent {rupees(activity.spent ?? 0)}{activity.budget ? <> of {rupees(activity.budget)}{(activity.spent ?? 0) > activity.budget ? <span className="font-semibold text-danger"> · {rupees((activity.spent ?? 0) - activity.budget)} over</span> : null}</> : null}</p> : null}
        {activity.items.length ? <ul>{activity.items.map((item) => <li className="border-b border-task-border last:border-b-0" key={item.id}><ItemRow item={item} onOpen={() => onOpen(item)} /></li>)}</ul>
          : <p className="py-3 text-sm text-task-text-muted">{activity.agency_id ? `When ${agency(activity.agency_id)} sends its plan, add it here.` : "Add what will be done."}</p>}
        {activity.can_edit ? <div className="flex flex-wrap gap-1 border-t border-task-border pt-1.5">{own ? null : <Mini onClick={() => setAdding(true)}><Plus className="size-4" />Add {word}</Mini>}<Mini onClick={() => setEditing(true)}><Pencil className="size-4" />Change activity</Mini></div> : null}
      </div> : null}
      {adding ? <ItemForm activity={activity} campaign={campaign} onClose={() => setAdding(false)} /> : null}
      {editing ? <EditActivity activity={activity} onClose={() => setEditing(false)} /> : null}
    </article>
  );
}

function ItemRow({ item, onOpen }: { item: Item; onOpen: () => void }) {
  const { store } = useMarket();
  const place = [item.branch_id && store(item.branch_id) !== item.name ? store(item.branch_id) : "", item.place ?? ""].filter((text) => text && text !== item.name).join(" · ");
  return (
    <button className="flex min-h-14 w-full items-center gap-3 py-2.5 text-left hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onOpen} type="button">
      <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{item.name}</span>{place ? <span className="block text-[13px] text-task-text-muted">{place}</span> : null}{item.outputs.length ? <span className="block text-[13px]">{promised(item.outputs)}</span> : null}</span>
      <span className="flex shrink-0 flex-col items-end gap-1"><StatePill state={itemState(item)} /><span className="text-[13px] text-task-text-muted">{item.is_done ? `Done ${day(item.done_on)}` : `By ${day(item.due_on)}`}</span></span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-task-text-muted" />
    </button>
  );
}

function ActivityForm({ campaign, side, start: kinds, onClose }: { campaign: Campaign; side: Side; start: ReturnType<typeof useMarket>["start"]["kinds"]; onClose: () => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [kind, setKind] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [agency, setAgency] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(campaign.owner_id);
  const [budget, setBudget] = useState("");
  return (
    <FormDrawer busy={busy} onClose={onClose} onSave={() => void run(() => saveMarketing("activity", null, { campaign_id: campaign.id, kind_id: kind, name: name || null, agency_id: agency, owner_id: owner, ...(start.sees_money ? { budget: toNumber(budget) } : {}) }), "Activity added").then((ok) => { if (ok) onClose(); })} save="Add activity" title={side === "online" ? "New online activity" : "New offline activity"}>
      <Pick label="Activity" onChange={setKind} options={kinds.filter((item) => item.side === side).map((item) => ({ id: item.id, name: item.name, active: item.is_active }))} required value={kind} />
      <Text label="Your own name for it, if needed" onChange={setName} value={name} />
      <Two><AgencyPick onChange={setAgency} value={agency} /><PersonPick onChange={setOwner} value={owner} /></Two>
      {start.sees_money ? <NumberInput label="Budget (₹)" onChange={setBudget} value={budget} /> : null}
    </FormDrawer>
  );
}
function EditActivity({ activity, onClose }: { activity: Activity; onClose: () => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [name, setName] = useState(activity.name);
  const [agency, setAgency] = useState(activity.agency_id);
  const [owner, setOwner] = useState(activity.owner_id);
  const [due, setDue] = useState(activity.due_on ?? "");
  const [budget, setBudget] = useState(activity.budget === null ? "" : String(activity.budget));
  const [note, setNote] = useState(activity.note ?? "");
  const [ask, setAsk] = useState<Question | null>(null);
  const remove = () => setAsk({ title: `Remove ${activity.name}?`, text: "Its plan and tasks are removed too. This works only while nothing in it is done.", confirm: "Remove", danger: true, done: "Removed", run: () => removeMarketing("activity", activity.id), after: onClose });
  return (
    <FormDrawer busy={busy} left={<Mini danger onClick={remove}>Remove</Mini>} onClose={onClose} onSave={() => void run(() => saveMarketing("activity", activity, { name, agency_id: agency, owner_id: owner, due_on: due || null, note, ...(start.sees_money ? { budget: toNumber(budget) } : {}) }), "Saved").then((ok) => { if (ok) onClose(); })} title="Change activity">
      <Text label="Name" onChange={setName} required value={name} />
      <Two><AgencyPick onChange={setAgency} value={agency} /><PersonPick onChange={setOwner} value={owner} /></Two>
      <Two><DateInput label="Finish by" onChange={setDue} required value={due} />{start.sees_money ? <NumberInput label="Budget (₹)" onChange={setBudget} value={budget} /> : null}</Two>
      <Text label="Note" long onChange={setNote} value={note} />
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </FormDrawer>
  );
}

// Tasks: the checklist of each activity ---------------------------------------------------------------------------------------------
function Tasks({ campaign }: { campaign: Campaign }) {
  const [showDone, setShowDone] = useState(false);
  const [form, setForm] = useState<Readonly<{ activity: Activity; step: Step | null }> | null>(null);
  const all = campaign.activities.flatMap((activity) => activity.steps);
  const done = all.filter((step) => step.done).length;
  return (
    <div className="space-y-5">
      {all.length ? <Progress done={done} label="Tasks done" total={all.length} /> : null}
      {done ? <Mini onClick={() => setShowDone(!showDone)}>{showDone ? "Hide finished tasks" : `Show ${done} finished`}</Mini> : null}
      {campaign.activities.map((activity) => { const steps = activity.steps.filter((step) => showDone || !step.done); return (
        <section key={activity.id}>
          <header className="flex min-h-11 items-center gap-2 border-b-2 border-task-border"><h2 className="min-w-0 flex-1 truncate font-extrabold tracking-[-0.02em]">{activity.name}</h2>{activity.can_edit ? <Mini label={`Add task to ${activity.name}`} onClick={() => setForm({ activity, step: null })}><Plus className="size-4" />Add task</Mini> : null}</header>
          {steps.length ? <ul>{steps.map((step) => <li className="border-b border-task-border" key={step.id}><StepRow onOpen={activity.can_edit ? () => setForm({ activity, step }) : undefined} step={step} /></li>)}</ul> : <p className="py-2 text-sm text-task-text-muted">{activity.steps.length ? "All done." : "No tasks."}</p>}
        </section>); })}
      {campaign.activities.length ? null : <EmptyState title="Add an activity first" />}
      {form ? <StepForm activity={form.activity} onClose={() => setForm(null)} step={form.step} /> : null}
    </div>
  );
}
export function Tick({ id, done, title, disabled }: { id: string; done: boolean; title: string; disabled: boolean }) {
  const { busy, run } = useRun();
  return <button aria-checked={done} aria-label={title} className="grid size-11 shrink-0 place-items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-40" disabled={disabled || busy} onClick={() => void run(() => tickStep(id, !done))} role="checkbox" type="button"><span className={cn("grid size-6 place-items-center rounded-md border-2", done ? "border-success bg-success text-task-bg" : "border-task-text-muted")}>{done ? <Check className="size-4" /> : null}</span></button>;
}
function StepRow({ step, onOpen }: { step: Step; onOpen: (() => void) | undefined }) {
  const { person } = useMarket();
  return (
    <div className="flex min-h-14 items-center gap-1.5 py-1.5">
      <Tick disabled={!step.can_do} done={step.done} id={step.id} title={step.title} />
      <div className="min-w-0 flex-1">{onOpen ? <button className={cn("min-h-9 text-left text-sm font-semibold underline-offset-2 hover:underline", step.done && "text-task-text-muted line-through")} onClick={onOpen} type="button">{step.title}</button> : <p className={cn("text-sm font-semibold", step.done && "text-task-text-muted line-through")}>{step.title}</p>}<p className="text-[13px] text-task-text-muted">{person(step.owner_id)} · {day(step.due_on)}</p></div>
      {step.late ? <Pill tone="danger">Late</Pill> : null}
    </div>
  );
}
function StepForm({ activity, step, onClose }: { activity: Activity; step: Step | null; onClose: () => void }) {
  const { busy, run } = useRun();
  const [title, setTitle] = useState(step?.title ?? "");
  const [owner, setOwner] = useState(step?.owner_id ?? activity.owner_id);
  const [due, setDue] = useState(step?.due_on ?? activity.due_on ?? "");
  const save = () => void run(() => saveMarketing("step", step, { ...(step ? {} : { activity_id: activity.id }), title, owner_id: owner, due_on: due || null }), step ? "Saved" : "Task added").then((ok) => { if (ok) onClose(); });
  return (
    <FormDrawer busy={busy} left={step ? <Mini danger onClick={() => void run(() => removeMarketing("step", step.id), "Removed").then((ok) => { if (ok) onClose(); })}>Remove</Mini> : null} onClose={onClose} onSave={save} title={step ? "Change task" : "New task"}>
      <Text label="What has to be done" onChange={setTitle} required value={title} />
      <Two><PersonPick label="Who will do it" onChange={setOwner} value={owner} /><DateInput label="By when" onChange={setDue} required value={due} /></Two>
    </FormDrawer>
  );
}
