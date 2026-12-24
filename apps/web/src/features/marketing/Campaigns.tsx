import { useMemo, useState } from "react";
import { Check, Plus } from "@/components/icons";
import { PHASE_LABEL, campaignAttention, campaignPhases, campaignState, currentPhase, inCampaignGroup, isDueNow, marketingCampaignPath, previewPlan, byUrgency, type Campaign, type CampaignGroup, type CampaignRow, type Goals, type Kind, type Side, type Work } from "@jewelos/core/marketing";
import { CAMPAIGN_LIMIT, readCampaigns, readMarketingHome, readWork, saveMarketing } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { CrmPageHeader, Drawer, EmptyState, Panel, Segmented } from "@/features/customers/crmUi";
import { cn } from "@/lib/utils";
import { AgencyPick, DateInput, FormDrawer, Loaded, NumberInput, PersonPick, Pick, Progress, StatePill, StorePick, Text, Two, day, longDay, num, rupees, toNumber, useLoad, useMarket, useRun } from "./kit";
import { WorkEditor, WorkList } from "./Work";

export const SIDES: readonly (readonly [Side, string])[] = [["online", "Online marketing"], ["offline", "Offline marketing"]];

export function CampaignCard({ campaign }: { campaign: CampaignRow }) {
  const { go } = useMarket();
  const href = marketingCampaignPath(campaign.id);
  const attention = campaignAttention(campaign); const phase = currentPhase(campaign);
  return (
    <a className="flex min-w-0 flex-col gap-3 ds-card p-4 hover:border-gold/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" href={href} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); go(href); }}>
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-words text-base font-extrabold tracking-[-0.02em]">{campaign.name}</h3><p className="text-[13px] text-task-text-muted">{day(campaign.start)} to {longDay(campaign.end)}</p></div><StatePill state={campaignState(campaign)} /></div>
      {phase && !campaign.closed ? <div><p className="text-sm"><span className="font-semibold">{PHASE_LABEL[phase.id]}</span> <span className="text-task-text-muted">{phase.note}</span></p>
        <div aria-hidden className="mt-1.5 grid grid-cols-5 gap-1">{campaignPhases(campaign).map((item) => <span className={cn("h-1.5 rounded-full", item.status === "done" ? "bg-success" : item.status === "blocked" ? "bg-danger" : item.status === "todo" ? "bg-task-muted ring-1 ring-task-border" : "bg-gold")} key={item.id} />)}</div></div> : null}
      <Progress done={campaign.done} label="Delivered" total={campaign.items} />
      {campaign.recorded.includes("visitors") || campaign.recorded.includes("customers") ? <p className="text-sm">{[campaign.recorded.includes("visitors") ? `${num(campaign.visitors)} store visitors` : "", campaign.recorded.includes("customers") ? `${num(campaign.customers)} bought` : "", campaign.sales ? rupees(campaign.sales) : ""].filter(Boolean).join(" · ")}</p> : null}
      {attention.length ? <p className={cn("text-[13px] font-semibold", campaign.problems || campaign.late || campaign.steps_late ? "text-danger" : "text-tint-amber-ink")}>{attention.join(" · ")}</p> : null}
    </a>
  );
}

const GROUPS: readonly (readonly [CampaignGroup, string, string])[] = [["active", "Active", "No campaign is running"], ["upcoming", "Upcoming", "No campaign is coming up"], ["attention", "Needs attention", "Nothing needs attention"], ["closed", "Closed", "No closed campaigns yet"]];
/** Where Marketing opens: the campaigns, and what needs somebody today. */
export function Campaigns() {
  const { start, search, go } = useMarket();
  const [show, setShow] = useState<CampaignGroup | null>(null);
  const home = useLoad(readMarketingHome, []);
  const closed = useLoad(() => show === "closed" ? readCampaigns("closed") : Promise.resolve(null), [show === "closed"]);
  const adding = search.get("new") === "1" && start.can.manage;
  return (
    <>
      <CrmPageHeader actions={start.can.manage ? <Button onClick={() => go("/marketing/campaigns?new=1")}><Plus className="size-4" />New campaign</Button> : null} title="Campaigns" />
      <Loaded state={home}>{(data) => {
        const count = (group: CampaignGroup) => data.campaigns.filter((row) => inCampaignGroup(row, group)).length;
        const group = show ?? (count("active") ? "active" : count("upcoming") ? "upcoming" : "active");
        const rows = [...(group === "closed" ? closed.data ?? [] : data.campaigns.filter((row) => inCampaignGroup(row, group)))].sort((a, b) => group === "closed" ? b.end.localeCompare(a.end) : a.start.localeCompare(b.start));
        const alerts = ([["late", data.late, "late"], ["today", data.today, "due today"], ["stuck", data.problems, "blocked"]] as const).filter(([, n]) => n > 0);
        return <>
          {alerts.length ? <div className="mb-4 flex flex-wrap gap-2">{alerts.map(([id, n, text]) => <button className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", id === "today" ? "bg-tint-gold text-tint-gold-ink" : "bg-tint-rose text-tint-rose-ink")} key={id} onClick={() => go(`/marketing/todo?who=all&show=${id}`)} type="button"><span className="text-base font-extrabold tabular-nums">{num(n)}</span>{text}</button>)}</div> : null}
          {start.sees_all ? null : <MyNow />}
          <Segmented className="mb-4" label="Show" onChange={setShow} options={GROUPS.map(([value, label]) => ({ value, label, ...(value === "closed" ? {} : { count: count(value) }) }))} value={group} />
          {group === "closed" && closed.data === null ? <Loaded state={closed}>{() => null}</Loaded> : rows.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map((campaign) => <CampaignCard campaign={campaign} key={campaign.id} />)}</div> : <EmptyState action={group === "active" && start.can.manage ? <Button onClick={() => go("/marketing/campaigns?new=1")}>New campaign</Button> : null} title={GROUPS.find(([id]) => id === group)![2]} />}
          {(group === "closed" ? closed.data?.length ?? 0 : data.campaigns.length) >= CAMPAIGN_LIMIT ? <p className="mt-3 text-[13px] text-task-text-muted">The newest {CAMPAIGN_LIMIT} are shown.</p> : null}
        </>;
      }}</Loaded>
      {adding ? <NewCampaign onClose={() => go("/marketing/campaigns")} /> : null}
    </>
  );
}
/** For people who do not plan campaigns: what they can do now, before the campaigns. */
function MyNow() {
  const { start, go } = useMarket();
  const state = useLoad(() => readWork({}), []);
  const [open, setOpen] = useState<Work | null>(null);
  const rows = (state.data?.rows ?? []).filter((work) => work.can_do && isDueNow(work, start.today)).sort(byUrgency);
  if (!rows.length) return null;
  return <Panel action={rows.length > 4 ? <Button onClick={() => go("/marketing/todo")} variant="ghost">All {rows.length}</Button> : null} className="mb-5" title="Your work now"><WorkList onOpen={setOpen} rows={rows.slice(0, 4)} />{open ? <WorkEditor onClose={() => setOpen(null)} work={open} /> : null}</Panel>;
}

type Details = Readonly<{ name: string; offer: string; branch_ids: readonly string[]; start: string; end: string; key_date: string; budget: string; owner_id: string | null; objective: string; wanted_action: string; goals: Readonly<Record<keyof Goals, string>> }>;
const NO_GOALS = { enquiries: "", visitors: "", customers: "", sales: "" };
const GOALS: readonly (readonly [keyof Goals, string])[] = [["enquiries", "Enquiries"], ["visitors", "Store visitors"], ["customers", "Customers who buy"], ["sales", "Sales (₹)"]];
function DetailFields({ value, set }: { value: Details; set: (next: Partial<Details>) => void }) {
  const { start } = useMarket();
  return (
    <>
      <Text label="Campaign name" onChange={(name) => set({ name })} placeholder="Akshaya Tritiya offer" required value={value.name} />
      <Text label="The offer" long onChange={(offer) => set({ offer })} placeholder="What customers get" value={value.offer} />
      <StorePick onChange={(branch_ids) => set({ branch_ids })} value={value.branch_ids} />
      <div className="grid gap-4 sm:grid-cols-3"><DateInput label="First day" onChange={(first) => set({ start: first, ...(value.end && value.end < first ? { end: first } : {}) })} required value={value.start} /><DateInput label="Last day" min={value.start} onChange={(end) => set({ end })} required value={value.end} /><DateInput label="Main day, if any" onChange={(key_date) => set({ key_date })} value={value.key_date} /></div>
      <Two><PersonPick onChange={(owner_id) => set({ owner_id })} value={value.owner_id} />{start.sees_money ? <NumberInput label="Total budget (₹)" onChange={(budget) => set({ budget })} value={value.budget} /> : null}</Two>
      <details className="rounded-xl border border-task-border px-3.5" open={!!value.objective || Object.values(value.goals).some(Boolean)}>
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Goal, if there is one</summary>
        <div className="space-y-4 pb-3.5"><Two><Text label="What should it achieve?" onChange={(objective) => set({ objective })} placeholder="Bring brides to the stores" value={value.objective} /><Text label="What should customers do?" onChange={(wanted_action) => set({ wanted_action })} placeholder="Book a visit" value={value.wanted_action} /></Two>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">{GOALS.filter(([key]) => key !== "sales" || start.sees_money).map(([key, title]) => <NumberInput key={key} label={title} onChange={(text) => set({ goals: { ...value.goals, [key]: text } })} value={value.goals[key]} whole={key !== "sales"} />)}</div></div>
      </details>
    </>
  );
}
const body = (value: Details, money: boolean) => ({ name: value.name, offer: value.offer, branch_ids: value.branch_ids, start: value.start, end: value.end, key_date: value.key_date || null, owner_id: value.owner_id, objective: value.objective, wanted_action: value.wanted_action,
  targets: Object.fromEntries(GOALS.filter(([key]) => key !== "sales" || money).map(([key]) => [key, toNumber(value.goals[key])])), ...(money ? { budget: toNumber(value.budget) } : {}) });

/** Two short steps: what the campaign is, then which activities it has. The agencies' plans are added later. */
function NewCampaign({ onClose }: { onClose: () => void }) {
  const { start, go } = useMarket();
  const { busy, run } = useRun();
  const past = useLoad(() => readCampaigns("all"), []);
  const campaigns = past.data ?? [];
  const [step, setStep] = useState<1 | 2>(1);
  const [copy, setCopy] = useState<string | null>(null);
  const [value, setValue] = useState<Details>({ name: "", offer: "", branch_ids: [], start: "", end: "", key_date: "", budget: "", owner_id: start.me, objective: "", wanted_action: "", goals: NO_GOALS });
  const [chosen, setChosen] = useState<Readonly<Record<string, Readonly<{ agency_id: string | null; owner_id: string | null }>>>>({});
  const toggle = (kind: Kind) => setChosen((old) => { const { [kind.id]: had, ...rest } = old; return had ? rest : { ...old, [kind.id]: { agency_id: null, owner_id: null } }; });
  const save = () => void run(async () => {
    const id = await saveMarketing("campaign", null, { ...body(value, start.sees_money), ...(copy ? { copy_from: copy } : { activities: start.kinds.filter((kind) => chosen[kind.id]).map((kind) => ({ kind_id: kind.id, ...chosen[kind.id] })) }) });
    go(marketingCampaignPath(id));
  }, "Campaign created");
  const last = step === 2 || !!copy;
  const preview = useMemo(() => value.start && value.end ? previewPlan(start.kinds.filter((kind) => chosen[kind.id]), { start: value.start, end: value.end, key: value.key_date || null }, value.branch_ids.length, start.today) : [], [chosen, start, value]);
  return (
    <Drawer description={copy ? undefined : `Step ${step} of 2`} footer={<>{step === 2 ? <Button className="mr-auto" onClick={() => setStep(1)} variant="ghost">Back</Button> : <Button onClick={onClose} variant="ghost">Cancel</Button>}<Button disabled={busy} form="new-campaign" type="submit">{busy ? "Saving…" : last ? "Create campaign" : "Next: choose activities"}</Button></>} onClose={onClose} title="New campaign" width="lg">
      <form className="space-y-4 pb-4" id="new-campaign" onSubmit={(event) => { event.preventDefault(); if (last) save(); else setStep(2); }}>
        {step === 1 ? <>
          <DetailFields set={(next) => setValue((old) => ({ ...old, ...next }))} value={value} />
          {campaigns.length ? <Pick empty="No, start fresh" label="Copy the plan of a past campaign?" onChange={setCopy} options={campaigns.map((row) => ({ id: row.id, name: `${row.name} (${longDay(row.start)})`, active: true }))} value={copy} /> : null}
        </> : SIDES.map(([side, title]) => (
          <section key={side}>
            <h3 className="mb-2 text-base font-extrabold tracking-[-0.02em]">{title}</h3>
            <div className="space-y-2">{start.kinds.filter((kind) => kind.side === side && kind.is_active).map((kind) => { const on = chosen[kind.id]; const set = (next: Partial<NonNullable<typeof on>>) => setChosen((old) => ({ ...old, [kind.id]: { agency_id: null, owner_id: null, ...old[kind.id], ...next } })); return (
              <div className={cn("rounded-xl border bg-task-bg", on ? "border-gold" : "border-task-border")} key={kind.id}>
                <button aria-pressed={!!on} className="flex min-h-12 w-full items-center gap-3 px-3.5 text-left font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => toggle(kind)} type="button"><span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-md border", on ? "border-gold bg-gold text-on-gold" : "border-task-border")}>{on ? <Check className="size-4" /> : null}</span>{kind.name}</button>
                {on ? <div className="border-t border-task-border px-3.5 py-3"><Two><AgencyPick onChange={(agency_id) => set({ agency_id })} value={on.agency_id} /><PersonPick empty="Same as the campaign" onChange={(owner_id) => set({ owner_id })} value={on.owner_id} /></Two></div> : null}
              </div>); })}</div>
          </section>
        ))}
        {step === 2 && preview.length ? <Preview rows={preview} /> : null}
      </form>
    </Drawer>
  );
}

function Preview({ rows }: { rows: ReturnType<typeof previewPlan> }) {
  const tasks = rows.reduce((sum, row) => sum + row.tasks.length, 0); const lines = rows.reduce((sum, row) => sum + row.lines, 0); const plans = rows.filter((row) => row.needsPlan).length;
  const some = (n: number, one: string, many: string) => n ? `${n} ${n === 1 ? one : many}` : "";
  return (
    <details className="rounded-xl bg-task-muted px-3.5">
      <summary className="min-h-12 cursor-pointer py-3.5 text-sm font-semibold">This creates {[some(plans, "plan to add", "plans to add"), some(lines, "thing to deliver", "things to deliver"), some(tasks, "task", "tasks")].filter(Boolean).join(", ")}</summary>
      <ul className="space-y-3 pb-4 text-sm">{rows.map((row) => <li key={row.kind}><p className="font-semibold">{row.kind}</p><ul className="text-[13px] text-task-text-muted">{row.needsPlan ? <li>Its plan is added next</li> : <li>{some(row.lines, "thing to deliver", "things to deliver")}</li>}{row.tasks.map((task) => <li key={task.title}>{task.title}{task.must ? " (must be confirmed)" : ""} · {day(task.due)}</li>)}</ul></li>)}</ul>
    </details>
  );
}

export function EditCampaign({ campaign, onClose }: { campaign: Campaign; onClose: () => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [value, setValue] = useState<Details>({ name: campaign.name, offer: campaign.offer ?? "", branch_ids: campaign.branch_ids, start: campaign.start, end: campaign.end, key_date: campaign.key_date ?? "", budget: campaign.budget === null ? "" : String(campaign.budget), owner_id: campaign.owner_id, objective: campaign.objective ?? "", wanted_action: campaign.wanted_action ?? "",
    goals: Object.fromEntries(GOALS.map(([key]) => [key, campaign.targets[key] === undefined ? "" : String(campaign.targets[key])])) as Details["goals"] });
  return <FormDrawer busy={busy} onClose={onClose} onSave={() => void run(() => saveMarketing("campaign", campaign, body(value, start.sees_money)), "Saved").then((ok) => { if (ok) onClose(); })} title="Change campaign"><DetailFields set={(next) => setValue((old) => ({ ...old, ...next }))} value={value} /></FormDrawer>;
}
