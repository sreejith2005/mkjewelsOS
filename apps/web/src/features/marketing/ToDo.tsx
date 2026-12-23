import { useState } from "react";
import { ChevronRight } from "@/components/icons";
import { marketingCampaignPath, workGroup, workTitle, type Work, type WorkGroup } from "@jewelos/core/marketing";
import { readWork } from "@jewelos/data/marketing/api";
import { CrmPageHeader, EmptyState, Panel, Pill, Segmented } from "@/features/customers/crmUi";
import { Tick } from "./Campaign";
import { Loaded, Mini, Pick, day, num, useLoad, useMarket } from "./kit";

const GROUPS: readonly (readonly [WorkGroup, string])[] = [["late", "Late"], ["today", "Today"], ["week", "Next 7 days"], ["later", "Later"]];

/** Everything that has to be done, by day: promised work, plans that are missing, and tasks. */
export function ToDo() {
  const { start, search, go } = useMarket();
  const show = search.get("show");
  // Everyone is everything this person may see: for a store manager that is the work at the store.
  const [mine, setMine] = useState(false);
  const [campaign, setCampaign] = useState<string | null>(null);
  const state = useLoad(() => readWork({ mine }), [mine]);
  return (
    <>
      <CrmPageHeader title="To Do" />
      <Loaded state={state}>{({ rows: all, total }) => {
        const campaigns = [...new Map(all.map((work) => [work.campaign_id, work.campaign])).entries()].map(([id, name]) => ({ id, name, active: true }));
        const rows = all.filter((work) => (!campaign || work.campaign_id === campaign) && (show !== "problems" || work.has_problem));
        const groups = GROUPS.map(([id, title]) => [id, title, rows.filter((work) => workGroup(work, start.today) === id)] as const).filter(([id, , list]) => list.length && (!show || show === "problems" || show === id));
        return <>
          <div className="mb-4 flex flex-wrap items-end gap-3"><Segmented label="Whose work" onChange={(value) => setMine(value === "mine")} options={[{ value: "all", label: "All work" }, { value: "mine", label: "My work" }]} value={mine ? "mine" : "all"} />{campaigns.length > 1 ? <div className="w-full sm:w-72"><Pick empty="All campaigns" label="Campaign" onChange={setCampaign} options={campaigns} value={campaign} /></div> : null}{show ? <Mini onClick={() => go("/marketing/todo")}>Show everything</Mini> : null}</div>
          {groups.length ? <div className="space-y-6">{groups.map(([id, title, list]) => <Panel count={list.length} key={id} title={<span className={id === "late" ? "text-danger" : undefined}>{title}</span>}><ul>{list.map((work) => <li className="border-b border-task-border last:border-b-0" key={work.id}><WorkRow work={work} /></li>)}</ul></Panel>)}</div> : <EmptyState title={show === "late" ? "Nothing is late" : show === "problems" ? "No problems" : "Nothing to do here"} />}
          {total > all.length ? <p className="mt-3 text-[13px] text-task-text-muted">The first {num(all.length)} of {num(total)} are shown.</p> : null}
        </>;
      }}</Loaded>
    </>
  );
}

function WorkRow({ work }: { work: Work }) {
  const { go, agency, person, start } = useMarket();
  const who = [work.what === "step" ? "" : work.agency_id ? agency(work.agency_id) : "", work.owner_id === start.me ? "You" : person(work.owner_id)].filter(Boolean).join(" · ");
  const text = <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{workTitle(work)}</span><span className="block text-[13px] text-task-text-muted">{[work.campaign, work.what === "step" ? work.activity : "", who, work.promised ? `${num(work.delivered)} of ${num(work.promised)} received` : ""].filter(Boolean).join(" · ")}</span>{work.has_problem ? <span className="block text-[13px] text-danger">{work.problem}</span> : null}</span>;
  const side = <span className="flex shrink-0 flex-col items-end gap-1 text-[13px] text-task-text-muted">{work.has_problem ? <Pill tone="danger">Problem</Pill> : null}<span className={work.is_late ? "font-semibold text-danger" : undefined}>{day(work.due_on)}</span></span>;
  if (work.what === "step") return <div className="flex min-h-14 items-center gap-1.5 py-2"><Tick disabled={!work.can_do} done={work.is_done} id={work.id} title={work.title} />{text}{side}</div>;
  return <button className="flex min-h-14 w-full items-center gap-3 py-2 pl-3 text-left hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => go(marketingCampaignPath(work.id))} type="button">{text}{side}<ChevronRight aria-hidden className="size-4 shrink-0 text-task-text-muted" /></button>;
}
