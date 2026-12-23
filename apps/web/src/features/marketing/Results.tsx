import { useRef, useState } from "react";
import { FileSpreadsheet, Printer } from "@/components/icons";
import { CAMPAIGN_STATE, marketingCampaignPath, percent, periodRange, type CampaignRow, type KindResult, type PeriodId } from "@jewelos/core/marketing";
import { readResults } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { CrmPageHeader, EmptyState, Panel } from "@/features/customers/crmUi";
import { Loaded, Rows, Tile, num, printDocument, rupees, saveExcel, useLoad, useMarket, useRun, type Column, type SheetData } from "./kit";

const PERIODS: readonly (readonly [PeriodId, string])[] = [["year", "This financial year"], ["quarter", "Last 3 months"], ["month", "This month"], ["last_year", "Last financial year"], ["all", "All time"]];
const sum = <T,>(rows: readonly T[], key: (row: T) => number | null) => rows.reduce((total, row) => total + (key(row) ?? 0), 0);

/** What all the marketing brought: campaign by campaign, and by kind of activity. */
export function Results() {
  const { start, go } = useMarket();
  const { busy, run } = useRun();
  const [period, setPeriod] = useState<PeriodId>("year");
  const page = useRef<HTMLDivElement>(null);
  const { from, to } = periodRange(period, start.today);
  const state = useLoad(() => readResults(from, to), [from, to]);
  const money = start.sees_money;
  const common = <T extends CampaignRow | KindResult>(): readonly Column<T>[] => [
    { title: "Work done", right: true, show: (row) => row.items ? `${row.done} of ${row.items}` : "—" }, { title: "On time", right: true, show: (row) => { const value = percent(row.on_time, row.done); return value === null ? "—" : `${value}%`; } },
    { title: "Spent", right: true, hide: !money, show: (row) => rupees(row.spent) }, { title: "Saw it", right: true, show: (row) => num(row.views) }, { title: "Enquiries", right: true, show: (row) => num(row.enquiries) }, { title: "Visitors", right: true, show: (row) => num(row.visitors) }, { title: "Bought", right: true, show: (row) => num(row.customers) }, { title: "Sales", right: true, hide: !money, show: (row) => rupees(row.sales) }];
  const sheet = (name: string, rows: readonly (CampaignRow | KindResult)[]): SheetData => ({ name, head: ["Name", "Work", "Done", "Done on time", "Late now", ...(money ? ["Spent"] : []), "People who saw it", "Enquiries", "Store visitors", "Customers who bought", ...(money ? ["Sales"] : [])], rows: rows.map((row) => [row.name, row.items, row.done, row.on_time, row.late, ...(money ? [row.spent] : []), row.views, row.enquiries, row.visitors, row.customers, ...(money ? [row.sales] : [])]) });
  return (
    <>
      <CrmPageHeader actions={state.data?.campaigns.length ? <><Button onClick={() => printDocument(page.current, "Marketing results")} variant="secondary"><Printer className="size-4" />Print or save as PDF</Button>{start.can.export ? <Button disabled={busy} onClick={() => void run(() => saveExcel("results", null, `Marketing results ${start.today}`, [sheet("Campaigns", state.data!.campaigns), sheet("Activities", state.data!.kinds)]))} variant="secondary"><FileSpreadsheet className="size-4" />Excel</Button> : null}</> : null} title="Results" />
      <select aria-label="Period" className="field mb-4 w-full sm:w-64" onChange={(event) => setPeriod(event.target.value as PeriodId)} value={period}>{PERIODS.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select>
      <Loaded state={state}>{({ campaigns, kinds }) => campaigns.length ? (
        <div className="space-y-6" ref={page}>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">{money ? null : <Tile label="Campaigns" value={campaigns.length} />}<Tile label="Store visitors" value={num(sum(campaigns, (row) => row.visitors))} /><Tile label="Customers who bought" value={num(sum(campaigns, (row) => row.customers))} />{money ? <><Tile label="Sales" value={rupees(sum(campaigns, (row) => row.sales))} /><Tile label="Spent" value={rupees(sum(campaigns, (row) => row.spent))} /></> : <Tile label="Enquiries" value={num(sum(campaigns, (row) => row.enquiries))} />}</div>
          <Panel title="By campaign"><Rows columns={[{ title: "Campaign", show: (row: CampaignRow) => <>{row.name}<span className="block text-xs font-normal text-task-text-muted">{CAMPAIGN_STATE[row.state].text}</span></> }, ...common<CampaignRow>()]} onOpen={(row) => go(marketingCampaignPath(row.id))} rows={campaigns} /></Panel>
          {kinds.length ? <Panel title="By kind of activity"><Rows columns={[{ title: "Activity", show: (row: KindResult & { id?: string }) => <>{row.name}<span className="block text-xs font-normal text-task-text-muted">{row.side === "online" ? "Online" : "Offline"}</span></> }, ...common<KindResult>()]} rows={kinds} /></Panel> : null}
        </div>) : <EmptyState title="No campaigns in this period" />}</Loaded>
    </>
  );
}
