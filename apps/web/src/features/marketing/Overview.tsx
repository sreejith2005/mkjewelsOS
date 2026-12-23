import { Plus } from "@/components/icons";
import { marketingCampaignPath, workTitle, type Work } from "@jewelos/core/marketing";
import { readMarketingHome } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { CrmPageHeader, EmptyState, Panel, Pill } from "@/features/customers/crmUi";
import { CampaignCard } from "./Campaigns";
import { Loaded, Tile, day, useLoad, useMarket } from "./kit";

/** What is running, what is late, and where to look first. */
export function Overview() {
  const { start, go } = useMarket();
  const state = useLoad(readMarketingHome, []);
  return (
    <>
      <CrmPageHeader actions={start.can.manage ? <Button onClick={() => go("/marketing/campaigns?new=1")}><Plus className="size-4" />New campaign</Button> : null} title="Marketing" />
      <Loaded state={state}>{(home) => (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Tile danger={home.late > 0} label="Late" onClick={() => go("/marketing/todo?show=late")} value={home.late} />
            <Tile label="Due today" onClick={() => go("/marketing/todo?show=today")} value={home.today} />
            <Tile label="Next 7 days" onClick={() => go("/marketing/todo?show=week")} value={home.week} />
            <Tile danger={home.problems > 0} label="Problems" onClick={() => go("/marketing/todo?show=problems")} value={home.problems} />
          </div>
          {home.attention.length ? <Panel title="Needs attention"><ul>{home.attention.map((work) => <li key={work.id}><AttentionRow work={work} /></li>)}</ul></Panel> : null}
          <Panel title="Campaigns now and coming up">
            {home.campaigns.length ? <div className="grid gap-3 pt-1 md:grid-cols-2 xl:grid-cols-3">{home.campaigns.map((campaign) => <CampaignCard campaign={campaign} key={campaign.id} />)}</div>
              : <EmptyState action={start.can.manage ? <Button onClick={() => go("/marketing/campaigns?new=1")}>New campaign</Button> : null} title="No campaign is running or coming up" />}
          </Panel>
        </div>
      )}</Loaded>
    </>
  );
}

function AttentionRow({ work }: { work: Work }) {
  const { go, agency, person } = useMarket();
  return (
    <button className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-1 border-b border-task-border py-2 text-left hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => go(marketingCampaignPath(work.id))} type="button">
      <span className="min-w-0 flex-1 basis-60"><span className="block font-semibold">{work.what === "plan" ? `${work.title}: plan not added yet` : workTitle(work)}</span><span className="block text-[13px] text-task-text-muted">{work.campaign} · {work.agency_id ? agency(work.agency_id) : person(work.owner_id)}</span>{work.has_problem ? <span className="block text-[13px] text-danger">{work.problem}</span> : null}</span>
      <Pill tone="danger">{work.has_problem ? "Problem" : `Late since ${day(work.due_on)}`}</Pill>
    </button>
  );
}
