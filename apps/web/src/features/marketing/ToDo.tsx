import { useState } from "react";
import { campaignOptions, myWorkGroup, addDays, type MyGroup, type Work } from "@jewelos/core/marketing";
import { readWork } from "@jewelos/data/marketing/api";
import { CrmPageHeader, EmptyState, Panel, Segmented } from "@/features/customers/crmUi";
import { Loaded, Mini, Pick, useLoad, useMarket } from "./kit";
import { WorkEditor, WorkList } from "./Work";

const GROUPS: readonly (readonly [MyGroup, string])[] = [["late", "Late"], ["today", "Today"], ["week", "Next 7 days"], ["stuck", "Blocked or waiting"], ["later", "Later, or without a date"], ["done", "Done in the last 30 days"]];
const FOLDED: readonly MyGroup[] = ["stuck", "later", "done"];

/** What can be done now, by day; what waits, comes later or is done is one press away. */
export function ToDo() {
  const { start, search, go } = useMarket();
  const show = search.get("show") === "problems" ? "stuck" : search.get("show") as MyGroup | null;
  // For a store manager "everyone" is the work at the store, which is theirs to follow.
  const [mine, setMine] = useState(search.get("who") !== "all" && start.sees_all);
  const [campaign, setCampaign] = useState<string | null>(null);
  const [open, setOpen] = useState<Work | null>(null);
  const [unfolded, setUnfolded] = useState<readonly MyGroup[]>(show ? [show] : []);
  const [done, setDone] = useState(false);
  const state = useLoad(() => readWork({ mine }), [mine]);
  const finished = useLoad(() => done ? readWork({ mine, done: true, from: addDays(start.today, -30), to: start.today }) : Promise.resolve(null), [done, mine]);
  return (
    <>
      <CrmPageHeader title="My work" />
      <Loaded state={state}>{({ rows: all, total }) => {
        const campaigns = campaignOptions(all);
        const rows = [...all, ...(finished.data?.rows ?? []).filter((work) => work.is_done)].filter((work) => !campaign || work.campaign_id === campaign);
        const groups = GROUPS.map(([id, title]) => [id, title, rows.filter((work) => myWorkGroup(work, start.today) === id)] as const).filter(([id, , list]) => list.length && (!show || show === id || id === "done"));
        const nothingNow = !groups.some(([id]) => !FOLDED.includes(id)) && !show;
        return <>
          <div className="mb-4 flex flex-wrap items-end gap-3"><Segmented label="Whose work" onChange={(value) => setMine(value === "mine")} options={[{ value: "mine", label: "My work" }, { value: "all", label: start.sees_all ? "Everyone" : "Mine and my store" }]} value={mine ? "mine" : "all"} />{campaigns.length > 1 ? <div className="w-full sm:w-72"><Pick empty="All campaigns" label="Campaign" onChange={setCampaign} options={campaigns} value={campaign} /></div> : null}{show ? <Mini onClick={() => go("/marketing/todo")}>Show everything</Mini> : null}</div>
          {nothingNow ? <EmptyState title="Nothing to do in the next 7 days" /> : null}
          {show && !groups.some(([id]) => id === show) ? <EmptyState title={show === "late" ? "Nothing is late" : show === "stuck" ? "Nothing is blocked" : "Nothing here"} /> : null}
          <div className="space-y-5">{groups.map(([id, title, list]) => { const folded = FOLDED.includes(id) && !unfolded.includes(id); return (
            <Panel action={FOLDED.includes(id) ? <Mini label={`${folded ? "Show" : "Hide"}: ${title}`} onClick={() => setUnfolded((old) => folded ? [...old, id] : old.filter((item) => item !== id))}>{folded ? "Show" : "Hide"}</Mini> : null} count={list.length} key={id} title={<span className={id === "late" ? "text-danger" : undefined}>{title}</span>}>{folded ? null : <WorkList onOpen={setOpen} rows={list} />}</Panel>); })}</div>
          {done ? null : <div className="mt-4"><Mini onClick={() => { setDone(true); setUnfolded((old) => [...old, "done"]); }}>Show what is done</Mini></div>}
          {total > all.length ? <p className="mt-3 text-[13px] text-task-text-muted">The first {all.length} of {total} are shown.</p> : null}
        </>;
      }}</Loaded>
      {open ? <WorkEditor key={open.id} onClose={() => setOpen(null)} work={open} /> : null}
    </>
  );
}
