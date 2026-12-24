import { useMemo, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronRight, FileSpreadsheet, FileText, Hourglass, Pencil, Plus, Printer } from "@/components/icons";
import { PHASE_LABEL, PHASE_STATUS, activityState, campaignPhases, campaignState, campaignWork, closeReview, currentPhase, itemState, nextStep, percent, totalOutputs, workTitle, type Activity, type Campaign, type Item, type NextStep, type Phase, type PhaseId, type ShorterLine, type Side, type Work } from "@jewelos/core/marketing";
import { closeCampaign, readCampaign, readSpend, removeMarketing, saveMarketing, shortenChecklist } from "@jewelos/data/marketing/api";
import { Button, Notice } from "@/components/ui";
import { BackButton, CrmPageHeader, Drawer, EmptyState, Panel, Pill } from "@/features/customers/crmUi";
import { useBackTab } from "@/lib/backStack";
import { cn } from "@/lib/utils";
import { EditCampaign, SIDES } from "./Campaigns";
import { ItemDrawer, ItemForm, OUTCOMES, ResultForm } from "./Item";
import { AgencyPick, Ask, DateInput, FormDrawer, Loaded, Mini, NumberInput, PersonPick, Pick, StatePill, Text, Two, day, longDay, num, printDocument, promised, rupees, saveExcel, toNumber, useLoad, useMarket, useRun, type Question } from "./kit";
import { CampaignReport, GoalList, reportSheets } from "./Report";
import { StepForm, WorkEditor, WorkList } from "./Work";

type View = PhaseId | "report";
const VIEWS: readonly View[] = ["define", "plan", "ready", "run", "close", "report"];
export function CampaignPage({ id }: { id: string }) {
  const state = useLoad(() => readCampaign(id), [id]);
  const { go } = useMarket();
  return <><BackButton label="Campaigns" onClick={() => go("/marketing/campaigns")} /><Loaded state={state}>{(campaign) => <Page campaign={campaign} />}</Loaded></>;
}

/** One campaign on one page: where it stands, what to do next, and the part that is being worked on. */
function Page({ campaign }: { campaign: Campaign }) {
  const { start, store, person, go } = useMarket();
  const { busy, run } = useRun();
  const phases = campaignPhases(campaign);
  // Until somebody chooses a part, the page follows the campaign: after a save it moves on by itself.
  const [chosen, setChosen] = useState<View | null>(null);
  const next = nextStep(campaign, start.today);
  const view: View = chosen ?? (next.kind === "work" && next.now ? next.work.stage : null) ?? currentPhase(campaign)?.id ?? "report";
  const choose = useBackTab("campaign", view, setChosen, VIEWS);
  const work = useMemo(() => campaignWork(campaign, start.today), [campaign, start.today]);
  // An address, an alert or a list can name one line of the campaign: it opens at once.
  const [open, setOpen] = useState<Work | null>(() => campaign.found === campaign.id ? null : work.find((row) => row.id === campaign.found) ?? null);
  const [form, setForm] = useState<"edit" | "result" | "shorten" | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  const report = useRef<HTMLDivElement>(null);
  const act = () => { if (next.kind === "work") setOpen(next.work); else if (next.kind === "define") setForm("edit"); else if (next.kind === "results") setForm("result"); else if (next.kind === "activities") choose("plan"); else if (next.kind === "close") choose("close"); };
  return (
    <>
      <CrmPageHeader actions={<>
        {view === "report" ? <><Button onClick={() => printDocument(report.current, campaign.name)} variant="secondary"><Printer className="size-4" />Print or save as PDF</Button>{start.can.export ? <Button disabled={busy} onClick={() => void run(() => saveExcel("campaign", campaign.id, campaign.name, reportSheets(campaign, start)))} variant="secondary"><FileSpreadsheet className="size-4" />Excel</Button> : null}</> : <Button onClick={() => choose("report")} variant="secondary"><FileText className="size-4" />Report</Button>}
        {campaign.can_plan && !campaign.closed ? <Button onClick={() => setForm("edit")} variant="secondary"><Pencil className="size-4" />Change</Button> : null}
      </>} meta={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><StatePill state={campaignState(campaign)} /><span>{day(campaign.start)} to {longDay(campaign.end)}</span>{campaign.key_date ? <span>Main day {day(campaign.key_date)}</span> : null}<span>{campaign.branch_ids.length ? campaign.branch_ids.map(store).join(", ") : "All stores"}</span><span>{person(campaign.owner_id)}</span></span>} title={campaign.name} />
      {campaign.state === "cancelled" ? null : <div className="mb-4 grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"><NextCard campaign={campaign} next={next} onAct={act} /><Figures campaign={campaign} /></div>}
      {campaign.can_shorten ? <div className="mb-4"><Notice><span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="min-w-0 flex-1 basis-60">This campaign still has the earlier long checklist.</span><Button onClick={() => setForm("shorten")} variant="secondary">See the shorter one</Button></span></Notice></div> : null}
      {campaign.state === "cancelled" ? null : <Roadmap onChoose={choose} phases={phases} view={view} />}
      {view === "report" ? <div ref={report}><CampaignReport campaign={campaign} /></div>
        : view === "define" ? <Define campaign={campaign} onEdit={() => setForm("edit")} />
        : view === "plan" ? <Plan campaign={campaign} />
        : view === "close" ? <Close campaign={campaign} onOpen={setOpen} onReport={() => choose("report")} onResult={() => setForm("result")} work={work} />
        : <Lines campaign={campaign} empty={view === "ready" ? "Nothing has to be prepared." : "Nothing is agreed yet."} onOpen={setOpen} work={work.filter((row) => view === "ready" ? row.stage === "ready" : row.stage === "run")} />}
      {(view === "define" || view === "plan") && campaign.can_plan && !campaign.closed ? <div className="mt-8 flex flex-wrap gap-2 border-t border-task-border pt-3">
        {campaign.state === "cancelled" ? <Mini onClick={() => void run(() => saveMarketing("campaign", campaign, { cancelled: false }), "The campaign is on again")}>Start this campaign again</Mini>
          : <Mini danger onClick={() => setAsk({ title: "Cancel this campaign?", text: "Everything entered is kept. Nobody is reminded about it any more.", confirm: "Cancel the campaign", danger: true, run: () => saveMarketing("campaign", campaign, { cancelled: true }) })}>Cancel campaign</Mini>}
        <Mini danger onClick={() => setAsk({ title: "Delete this campaign?", text: "Only a campaign with no finished work, spend or results can be deleted.", confirm: "Delete", danger: true, done: "Deleted", run: async () => { await removeMarketing("campaign", campaign.id); go("/marketing/campaigns"); } })}>Delete campaign</Mini>
      </div> : null}
      {campaign.state === "cancelled" && campaign.can_plan && view === "report" ? <div className="mt-6"><Mini onClick={() => void run(() => saveMarketing("campaign", campaign, { cancelled: false }), "The campaign is on again")}>Start this campaign again</Mini></div> : null}
      {open ? <WorkEditor campaign={campaign} key={open.id} onClose={() => setOpen(null)} work={open} /> : null}
      {form === "edit" ? <EditCampaign campaign={campaign} onClose={() => setForm(null)} /> : form === "result" ? <ResultForm activityId={null} campaignId={campaign.id} onClose={() => setForm(null)} row={null} /> : form === "shorten" ? <Shorten campaign={campaign} onClose={() => setForm(null)} /> : null}
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </>
  );
}

// Where it stands ------------------------------------------------------------------------------------------------------------------
const NEXT_BUTTON = { plan: "Add the plan", item: "Update", step: "Open" } as const;
function NextCard({ campaign, next, onAct }: { campaign: Campaign; next: NextStep; onAct: () => void }) {
  const { person, start } = useMarket();
  const who = (id: string | null) => id === start.me ? "you" : person(id);
  let title: string; let under = ""; let button: string | null = null; const waiting = next.kind === "wait";
  if (next.kind === "define") { title = "Write the offer or the goal"; button = "Write it"; }
  else if (next.kind === "activities") { title = "Choose what will be done"; button = "Choose activities"; }
  else if (next.kind === "results") { title = "Enter what the campaign brought"; button = "Add results"; }
  else if (next.kind === "close") { title = "Review the campaign and close it"; button = "Review"; }
  else if (next.kind === "work") {
    const { work } = next;
    title = workTitle(work); button = work.what === "step" && work.level === "must" ? "Confirm" : NEXT_BUTTON[work.what];
    under = [work.what === "step" ? work.activity : "", work.due_on ? `by ${day(work.due_on)}` : "", work.owner_id === start.me ? "" : person(work.owner_id), work.is_late ? "late" : next.now ? "" : "not due yet", next.more ? `${next.more} more after this` : ""].filter(Boolean).join(" · ");
  } else if (next.kind === "wait") {
    title = `Waiting for ${who(next.for)}`;
    under = [next.work.has_problem ? `${workTitle(next.work)}: ${next.work.problem ?? "blocked"}` : next.work.held ? `${next.work.held} (for ${workTitle(next.work)})` : workTitle(next.work), next.work.due_on ? `by ${day(next.work.due_on)}` : ""].filter(Boolean).join(" · ");
    if (next.work.has_problem && next.work.can_do) button = "Open";
  } else title = campaign.closed ? `Closed on ${longDay(campaign.closed_on)}` : campaign.state === "upcoming" ? `Everything is ready. It starts on ${day(campaign.start)}` : `Everything so far is done. It runs until ${day(campaign.end)}`;
  const Icon = waiting ? Hourglass : next.kind === "none" ? CheckCircle2 : ArrowRight;
  return (
    <section aria-label="Next action" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-hero p-4 text-hero-text dark:ring-1 dark:ring-inset dark:ring-task-border sm:p-5">
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-hero-gold/20 text-hero-gold"><Icon className="size-5" /></span>
      <div className="min-w-0 flex-1 basis-48"><p className="text-[13px] font-semibold text-hero-gold">{next.kind === "none" ? "Nothing to do now" : waiting ? "Waiting" : "Next action"}</p><p className="break-words text-lg font-extrabold leading-snug tracking-[-0.02em]">{title}</p>{under ? <p className="mt-0.5 text-[13px] text-hero-muted">{under}</p> : null}</div>
      {button ? <button className="min-h-11 w-full rounded-full bg-hero-gold px-5 text-sm font-bold text-hero hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hero-gold sm:w-auto" onClick={onAct} type="button">{button}</button> : null}
    </section>
  );
}
function Figures({ campaign }: { campaign: Campaign }) {
  const share = percent(campaign.done, campaign.items);
  const rows: readonly (readonly [string, string, boolean?])[] = [
    ["Delivered", campaign.items ? `${campaign.done} of ${campaign.items}${share === null ? "" : ` (${share}%)`}` : campaign.waiting ? "No plan yet" : "Nothing agreed yet"],
    ["Ready to start", campaign.ready ? `${campaign.ready_done} of ${campaign.ready} checks` : "Nothing to prepare"],
    ["Late", String(campaign.late + campaign.steps_late), campaign.late + campaign.steps_late > 0],
    ["Results", campaign.recorded.length ? OUTCOMES.filter(([key]) => campaign.recorded.includes(key)).slice(0, 2).map(([key, title]) => `${title.replace(" (₹)", "")} ${key === "sales" ? rupees(campaign.sales) : num(campaign[key])}`).join(", ") : campaign.no_results_reason ? "None expected" : "Not recorded yet"],
  ];
  return (
    <section aria-label="Where it stands" className="ds-card p-4 sm:px-5">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">{rows.map(([title, value, danger]) => <div className="min-w-0" key={title}><dt className="text-[13px] text-task-text-muted">{title}</dt><dd className={cn("break-words text-[15px] font-bold", danger && "text-danger")}>{value}</dd></div>)}</dl>
      {campaign.whole ? null : <p className="mt-2 text-[13px] text-task-text-muted">Only your part of the campaign.</p>}
    </section>
  );
}
function Roadmap({ phases, view, onChoose }: { phases: readonly Phase[]; view: View; onChoose: (view: View) => void }) {
  const at = phases.findIndex((phase) => phase.id === view); const shown = phases[at];
  return (
    <nav aria-label="Parts of the campaign" className="mb-5">
      <ol className="grid grid-cols-5 gap-1.5 sm:gap-2.5">{phases.map((phase, index) => { const on = phase.id === view; const state = PHASE_STATUS[phase.status]; return (
        <li className="min-w-0" key={phase.id}>
          <button aria-current={on ? "step" : undefined} aria-label={`${index + 1}. ${phase.label}: ${state.text}. ${phase.note}`} className={cn("flex h-full min-h-11 w-full flex-col items-center gap-1.5 rounded-xl border bg-task-bg px-1.5 py-2 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold sm:items-start sm:px-3.5 sm:py-3 sm:text-left", on ? "border-gold ring-1 ring-gold" : "border-task-border hover:border-gold/60")} onClick={() => onChoose(phase.id)} type="button">
            <span className="flex items-center gap-2"><span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold tabular-nums", phase.status === "done" ? "bg-tint-green text-tint-green-ink" : phase.status === "blocked" ? "bg-tint-rose text-tint-rose-ink" : phase.status === "todo" ? "bg-tint-slate text-tint-slate-ink" : "bg-gold text-on-gold")}>{phase.status === "done" ? <CheckCircle2 className="size-4" /> : index + 1}</span><span className="hidden font-extrabold tracking-[-0.02em] sm:block">{phase.label}</span></span>
            <span className="line-clamp-2 text-[11px] font-semibold leading-tight sm:hidden">{phase.label}</span>
            <span className="hidden sm:block"><Pill tone={state.tone}>{state.text}</Pill></span>
            <span className="hidden text-[13px] text-task-text-muted sm:block">{phase.note}</span>
          </button>
        </li>); })}</ol>
      {shown ? <p className="mt-2 flex flex-wrap items-center gap-2 text-sm sm:hidden"><span className="font-extrabold">{PHASE_LABEL[shown.id]}</span><Pill tone={PHASE_STATUS[shown.status].tone}>{PHASE_STATUS[shown.status].text}</Pill><span className="text-task-text-muted">{shown.note}</span></p> : null}
    </nav>
  );
}

// 1. Define ------------------------------------------------------------------------------------------------------------------------
function Define({ campaign, onEdit }: { campaign: Campaign; onEdit: () => void }) {
  const { store, person } = useMarket();
  const facts: readonly (readonly [string, string | null])[] = [["Goal", campaign.objective], ["What customers should do", campaign.wanted_action], ["The offer", campaign.offer], ["Stores", campaign.branch_ids.length ? campaign.branch_ids.map(store).join(", ") : "All stores"], ["Dates", `${day(campaign.start)} to ${longDay(campaign.end)}${campaign.key_date ? `, main day ${day(campaign.key_date)}` : ""}`], ["Person in charge", person(campaign.owner_id)], ["Budget", campaign.budget ? rupees(campaign.budget) : null]];
  return (
    <Panel action={campaign.can_plan && !campaign.closed ? <Mini onClick={onEdit}><Pencil className="size-4" />Change</Mini> : null} title="The campaign">
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">{facts.filter(([, value]) => value).map(([title, value]) => <div className="min-w-0" key={title}><dt className="text-[13px] text-task-text-muted">{title}</dt><dd className="whitespace-pre-line break-words font-medium">{value}</dd></div>)}</dl>
      {Object.keys(campaign.targets).length ? <div className="mt-4 border-t border-task-border pt-3"><GoalList campaign={campaign} /></div> : null}
    </Panel>
  );
}

// 3 and 4. What has to be ready, and what is delivered ----------------------------------------------------------------------------------
function Lines({ campaign, work, onOpen, empty }: { campaign: Campaign; work: readonly Work[]; onOpen: (work: Work) => void; empty: string }) {
  const { agency } = useMarket();
  const [showDone, setShowDone] = useState(false);
  const done = work.filter((row) => row.is_done).length;
  const shown = work.filter((row) => showDone || !row.is_done);
  const groups = campaign.activities.map((activity) => [activity, shown.filter((row) => row.activity_id === activity.id), work.filter((row) => row.activity_id === activity.id)] as const).filter(([, list]) => list.length);
  return (
    <div className="space-y-4">
      {done ? <Mini onClick={() => setShowDone(!showDone)}>{showDone ? "Hide what is done" : `Show ${done} done`}</Mini> : null}
      {groups.length ? groups.map(([activity, list, all]) => <Panel count={`${all.filter((row) => row.is_done).length} of ${all.length}`} key={activity.id} title={activity.name}>{activity.agency_id ? <p className="-mt-1 mb-1 text-[13px] text-task-text-muted">{agency(activity.agency_id)}</p> : null}<WorkList inCampaign onOpen={onOpen} rows={list} /></Panel>)
        : <EmptyState title={work.length ? "Everything here is done" : empty} />}
    </div>
  );
}

// 5. Results and close -------------------------------------------------------------------------------------------------------------------
function Close({ campaign, work, onOpen, onResult, onReport }: { campaign: Campaign; work: readonly Work[]; onOpen: (work: Work) => void; onResult: () => void; onReport: () => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [note, setNote] = useState("");
  const [none, setNone] = useState("");
  const [skipResults, setSkipResults] = useState(false);
  const [ask, setAsk] = useState<Question | null>(null);
  const review = closeReview(campaign, start.today);
  const must = [...review.plans, ...review.deliveries, ...review.confirm];
  const spend = useLoad(() => start.sees_money ? readSpend(campaign.id) : Promise.resolve([]), [campaign.id, start.sees_money]);
  const unpaid = (spend.data ?? []).filter((row) => !row.paid_on);
  const ready = !review.running && !must.length && (!review.tasks.length || note.trim()) && (review.measured || (skipResults && none.trim()));
  if (campaign.closed) return (
    <Panel title="Closed">
      <p className="text-sm">Closed on {longDay(campaign.closed_on)}.</p>
      {campaign.close_note ? <p className="mt-1 whitespace-pre-line text-sm">{campaign.close_note}</p> : null}
      {campaign.no_results_reason ? <p className="mt-1 text-sm">No results: {campaign.no_results_reason}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2"><Button onClick={onReport}>Open the report</Button>{campaign.can_plan ? <><Button onClick={onResult} variant="secondary">Add a later result</Button><Button disabled={busy} onClick={() => setAsk({ title: "Open this campaign again?", text: "Work and the checklist can be changed again. Everything entered stays.", confirm: "Open again", done: "The campaign is open again", run: () => closeCampaign(campaign, false) })} variant="ghost">Open again</Button></> : null}</div>
      {ask ? <Ask onClose={() => setAsk(null)} question={ask} /> : null}
    </Panel>
  );
  return (
    <div className="space-y-4">
      <Panel action={campaign.can_plan ? <Mini onClick={onResult}><Plus className="size-4" />Add result</Mini> : null} title="What it brought">
        <GoalList campaign={campaign} />
        {!review.measured && campaign.can_plan ? <label className="mt-2 flex min-h-11 items-center gap-2.5 text-sm"><input checked={skipResults} className="size-5 accent-gold" onChange={(event) => setSkipResults(event.target.checked)} type="checkbox" />There are no results to enter</label> : null}
        {!review.measured && skipResults ? <Text label="Why not?" onChange={setNone} required value={none} /> : null}
      </Panel>
      {must.length ? <Panel count={must.length} title="Finish first"><WorkList inCampaign onOpen={onOpen} rows={must} /></Panel> : null}
      {review.tasks.length ? <Panel count={review.tasks.length} title="Tasks still open"><WorkList inCampaign onOpen={onOpen} rows={review.tasks} /></Panel> : null}
      {review.short.length ? <Panel count={review.short.length} title="Less than promised"><ul className="text-sm">{review.short.map((item) => <li className="border-b border-task-border py-2 last:border-b-0" key={item.id}><span className="font-semibold">{item.name}</span> · {promised(item.outputs)}<span className="block text-task-text-muted">{item.done_note}</span></li>)}</ul></Panel> : null}
      {work.some((row) => row.stage === "close" && row.is_done) ? <p className="flex items-center gap-1.5 text-[13px] text-task-text-muted"><CheckCircle2 aria-hidden className="size-4" />{work.filter((row) => row.stage === "close" && row.is_done).length} closing tasks done</p> : null}
      {unpaid.length ? <p className="text-sm">{unpaid.length === 1 ? "1 payment is" : `${unpaid.length} payments are`} still open: {rupees(unpaid.reduce((sum, row) => sum + row.amount, 0))}. The campaign can be closed before that.</p> : null}
      {campaign.can_plan ? <section aria-label="Close the campaign" className="ds-card space-y-3 p-4 sm:px-5">
        {review.running ? <p className="text-sm">It runs until {longDay(campaign.end)} and can be closed from that day.</p> : <>
          {review.tasks.length && !must.length ? <Text label="Tasks are still open. Why can it be closed?" long onChange={setNote} required value={note} /> : null}
          <Button disabled={busy || !ready} onClick={() => void run(() => closeCampaign(campaign, true, note || null, review.measured ? null : none), "Campaign closed")}>Close the campaign</Button>
          {must.length ? <p className="text-[13px] text-task-text-muted">{must.length === 1 ? "1 thing" : `${must.length} things`} above first: finish it, or write why it will not happen.</p> : !review.measured && !skipResults ? <p className="text-[13px] text-task-text-muted">Enter the results first.</p> : null}
        </>}
      </section> : null}
    </div>
  );
}

/** What the shorter checklist changes, before anybody agrees to it. */
function Shorten({ campaign, onClose }: { campaign: Campaign; onClose: () => void }) {
  const { busy, run } = useRun();
  const state = useLoad(() => shortenChecklist(campaign, false), [campaign.id, campaign.version]);
  const part = (rows: readonly ShorterLine[], what: ShorterLine["what"], title: string) => { const list = rows.filter((row) => row.what === what && (what !== "add" || row.level !== "tip")); return list.length ? <Panel count={list.length} title={title}><ul className="text-sm">{list.map((row, index) => <li className="border-b border-task-border py-2 last:border-b-0" key={index}><span className="font-semibold">{row.title}</span>{row.level === "must" ? <Pill className="ml-2" tone="gold">Must be confirmed</Pill> : null}<span className="block text-[13px] text-task-text-muted">{row.activity}</span></li>)}</ul></Panel> : null; };
  return (
    <Drawer footer={<><Button onClick={onClose} variant="ghost">Keep the long one</Button><Button disabled={busy || !state.data} onClick={() => void run(() => shortenChecklist(campaign, true), "The checklist is shorter now").then((ok) => { if (ok) onClose(); })}>Use the shorter one</Button></>} onClose={onClose} title="A shorter checklist" width="lg">
      <Loaded state={state}>{(rows) => <div className="space-y-4 pb-4"><p className="text-sm">What is done stays done. Nothing is marked as done for you.</p>{part(rows, "add", "New, in place of several")}{part(rows, "keep", "Stays as it is")}{part(rows, "drop", "Not asked for any more")}</div>}</Loaded>
    </Drawer>
  );
}

// 2. Plan: Online and Offline, the activities in each, and under them what was promised ---------------------------------------------
function Plan({ campaign }: { campaign: Campaign }) {
  const { start } = useMarket();
  const [openItem, setOpenItem] = useState<string | null>(campaign.found);
  const [adding, setAdding] = useState<Side | null>(null);
  const spot = campaign.activities.flatMap((activity) => activity.items.map((item) => ({ activity, item }))).find(({ item }) => item.id === openItem);
  return (
    <div className="space-y-7">
      {SIDES.map(([side, title]) => { const list = campaign.activities.filter((activity) => activity.side === side); const items = list.flatMap((activity) => activity.items); return (
        <section aria-label={title} key={side}>
          <header className="mb-2.5 flex min-h-11 flex-wrap items-center gap-x-3"><h2 className="text-lg font-extrabold tracking-[-0.02em]">{title}</h2>{items.length ? <span className="text-[13px] text-task-text-muted">{items.filter((item) => item.is_done).length} of {items.length} done</span> : null}{campaign.can_plan && !campaign.closed ? <span className="ml-auto"><Mini label={`Add activity to ${title}`} onClick={() => setAdding(side)}><Plus className="size-4" />Add activity</Mini></span> : null}</header>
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
  const [task, setTask] = useState(false);
  const tips = activity.steps.filter((step) => step.level === "tip");
  const own = activity.items.length === 1 && activity.items[0]!.id === activity.id;
  return (
    <article className="ds-card">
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
        {tips.length ? <details className="border-t border-task-border"><summary className="min-h-11 cursor-pointer py-3 text-[13px] font-semibold text-task-text-muted">Preparation tips</summary><ul className="list-disc space-y-1 pb-3 pl-5 text-sm">{tips.map((step) => <li key={step.id}>{step.title}</li>)}</ul></details> : null}
        {activity.can_edit && !campaign.closed ? <div className="flex flex-wrap gap-1 border-t border-task-border pt-1.5">{own ? null : <Mini onClick={() => setAdding(true)}><Plus className="size-4" />Add {word}</Mini>}<Mini onClick={() => setTask(true)}><Plus className="size-4" />Add task</Mini><Mini onClick={() => setEditing(true)}><Pencil className="size-4" />Change activity</Mini></div> : null}
      </div> : null}
      {adding ? <ItemForm activity={activity} campaign={campaign} onClose={() => setAdding(false)} /> : null}
      {task ? <StepForm activity={activity} onClose={() => setTask(false)} step={null} /> : null}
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
