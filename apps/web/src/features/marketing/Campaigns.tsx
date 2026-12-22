import { useState } from "react";
import { Check, Plus } from "@/components/icons";
import { CAMPAIGN_STATE, marketingCampaignPath, type Campaign, type CampaignRow, type Kind, type Side } from "@jewelos/core/marketing";
import { readCampaigns, saveMarketing } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { CrmPageHeader, Drawer, EmptyState, Segmented } from "@/features/customers/crmUi";
import { cn } from "@/lib/utils";
import { AgencyPick, DateInput, FormDrawer, Loaded, NumberInput, PersonPick, Pick, Progress, StatePill, StorePick, Text, Two, day, longDay, num, rupees, toNumber, useLoad, useMarket, useRun } from "./kit";

export const SIDES: readonly (readonly [Side, string])[] = [["online", "Online marketing"], ["offline", "Offline marketing"]];

export function CampaignCard({ campaign }: { campaign: CampaignRow }) {
  const { go } = useMarket();
  const href = marketingCampaignPath(campaign.id);
  const notes = [campaign.late ? `${campaign.late} late` : "", campaign.problems ? `${campaign.problems} with a problem` : "", campaign.waiting ? `${campaign.waiting} waiting for a plan` : ""].filter(Boolean);
  return (
    <a className="flex min-w-0 flex-col gap-3 rounded-xl border border-task-border bg-task-bg p-4 hover:border-gold/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" href={href} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); go(href); }}>
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-words text-base font-extrabold tracking-[-0.02em]">{campaign.name}</h3><p className="text-[13px] text-task-text-muted">{day(campaign.start)} to {longDay(campaign.end)}</p></div><StatePill state={CAMPAIGN_STATE[campaign.state]} /></div>
      <Progress done={campaign.done} total={campaign.items} />
      <dl className="grid grid-cols-2 gap-2 text-sm"><div><dt className="text-[13px] text-task-text-muted">Online</dt><dd className="font-semibold">{campaign.online ? `${campaign.online_done} of ${campaign.online}` : "—"}</dd></div><div><dt className="text-[13px] text-task-text-muted">Offline</dt><dd className="font-semibold">{campaign.offline ? `${campaign.offline_done} of ${campaign.offline}` : "—"}</dd></div>
        {campaign.visitors || campaign.customers ? <><div><dt className="text-[13px] text-task-text-muted">Store visitors</dt><dd className="font-semibold">{num(campaign.visitors)}</dd></div><div><dt className="text-[13px] text-task-text-muted">Bought</dt><dd className="font-semibold">{num(campaign.customers)}{campaign.sales ? ` · ${rupees(campaign.sales)}` : ""}</dd></div></> : null}</dl>
      {notes.length ? <p className={cn("text-[13px] font-semibold", campaign.late || campaign.problems ? "text-danger" : "text-task-text-muted")}>{notes.join(" · ")}</p> : null}
    </a>
  );
}

type Show = "current" | "finished" | "all";
export function Campaigns() {
  const { start, search, go } = useMarket();
  const [show, setShow] = useState<Show>("current");
  const state = useLoad(readCampaigns, []);
  const adding = search.get("new") === "1" && start.can.manage;
  return (
    <>
      <CrmPageHeader actions={start.can.manage ? <Button onClick={() => go("/marketing/campaigns?new=1")}><Plus className="size-4" />New campaign</Button> : null} title="Campaigns" />
      <Loaded state={state}>{(all) => {
        const rows = all.filter((row) => show === "all" || (show === "current") === (row.state === "running" || row.state === "upcoming"));
        const shown = show === "current" ? [...rows].sort((a, b) => a.start.localeCompare(b.start)) : rows;
        return <>
          <Segmented className="mb-4" label="Show" onChange={setShow} options={[{ value: "current", label: "Now and coming up" }, { value: "finished", label: "Finished" }, { value: "all", label: "All" }]} value={show} />
          {shown.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{shown.map((campaign) => <CampaignCard campaign={campaign} key={campaign.id} />)}</div> : <EmptyState title={show === "finished" ? "No finished campaigns yet" : "No campaigns here yet"} />}
          {adding ? <NewCampaign campaigns={all} onClose={() => go("/marketing/campaigns")} /> : null}
        </>;
      }}</Loaded>
    </>
  );
}

type Details = Readonly<{ name: string; offer: string; branch_ids: readonly string[]; start: string; end: string; key_date: string; budget: string; owner_id: string | null }>;
function DetailFields({ value, set }: { value: Details; set: (next: Partial<Details>) => void }) {
  const { start } = useMarket();
  return (
    <>
      <Text label="Campaign name" onChange={(name) => set({ name })} placeholder="Akshaya Tritiya offer" required value={value.name} />
      <Text label="The offer" long onChange={(offer) => set({ offer })} placeholder="What customers get" value={value.offer} />
      <StorePick onChange={(branch_ids) => set({ branch_ids })} value={value.branch_ids} />
      <div className="grid gap-4 sm:grid-cols-3"><DateInput label="First day" onChange={(first) => set({ start: first, ...(value.end && value.end < first ? { end: first } : {}) })} required value={value.start} /><DateInput label="Last day" min={value.start} onChange={(end) => set({ end })} required value={value.end} /><DateInput label="Main day, if any" onChange={(key_date) => set({ key_date })} value={value.key_date} /></div>
      <Two><PersonPick onChange={(owner_id) => set({ owner_id })} value={value.owner_id} />{start.sees_money ? <NumberInput label="Total budget (₹)" onChange={(budget) => set({ budget })} value={value.budget} /> : null}</Two>
    </>
  );
}
const body = (value: Details, money: boolean) => ({ name: value.name, offer: value.offer, branch_ids: value.branch_ids, start: value.start, end: value.end, key_date: value.key_date || null, owner_id: value.owner_id, ...(money ? { budget: toNumber(value.budget) } : {}) });

/** Two short steps: what the campaign is, then which activities it has. The agencies' plans are added later. */
function NewCampaign({ campaigns, onClose }: { campaigns: readonly CampaignRow[]; onClose: () => void }) {
  const { start, go } = useMarket();
  const { busy, run } = useRun();
  const [step, setStep] = useState<1 | 2>(1);
  const [copy, setCopy] = useState<string | null>(null);
  const [value, setValue] = useState<Details>({ name: "", offer: "", branch_ids: [], start: "", end: "", key_date: "", budget: "", owner_id: start.me });
  const [chosen, setChosen] = useState<Readonly<Record<string, Readonly<{ agency_id: string | null; owner_id: string | null }>>>>({});
  const toggle = (kind: Kind) => setChosen((old) => { const { [kind.id]: had, ...rest } = old; return had ? rest : { ...old, [kind.id]: { agency_id: null, owner_id: null } }; });
  const save = () => void run(async () => {
    const id = await saveMarketing("campaign", null, { ...body(value, start.sees_money), ...(copy ? { copy_from: copy } : { activities: start.kinds.filter((kind) => chosen[kind.id]).map((kind) => ({ kind_id: kind.id, ...chosen[kind.id] })) }) });
    go(marketingCampaignPath(id));
  }, "Campaign created");
  const last = step === 2 || !!copy;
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
      </form>
    </Drawer>
  );
}

export function EditCampaign({ campaign, onClose }: { campaign: Campaign; onClose: () => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [value, setValue] = useState<Details>({ name: campaign.name, offer: campaign.offer ?? "", branch_ids: campaign.branch_ids, start: campaign.start, end: campaign.end, key_date: campaign.key_date ?? "", budget: campaign.budget === null ? "" : String(campaign.budget), owner_id: campaign.owner_id });
  return <FormDrawer busy={busy} onClose={onClose} onSave={() => void run(() => saveMarketing("campaign", campaign, body(value, start.sees_money)), "Saved").then((ok) => { if (ok) onClose(); })} title="Change campaign"><DetailFields set={(next) => setValue((old) => ({ ...old, ...next }))} value={value} /></FormDrawer>;
}
