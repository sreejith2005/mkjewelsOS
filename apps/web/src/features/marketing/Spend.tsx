import { useState } from "react";
import { FileSpreadsheet, Plus } from "@/components/icons";
import type { CampaignRow, Spend } from "@jewelos/core/marketing";
import { readCampaign, readCampaigns, readSpend, removeMarketing, saveMarketing } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { CrmPageHeader, EmptyState, Pill } from "@/features/customers/crmUi";
import { AgencyPick, DateInput, FormDrawer, Loaded, Mini, NumberInput, Pick, Rows, Text, Tile, Two, day, longDay, rupees, saveExcel, toNumber, useLoad, useMarket, useRun } from "./kit";

/** What was spent, on what, and whether it is paid. */
export function SpendPage() {
  const { start, agency } = useMarket();
  const { busy, run } = useRun();
  const [campaign, setCampaign] = useState<string | null>(null);
  const [form, setForm] = useState<Spend | "new" | null>(null);
  const campaigns = useLoad(readCampaigns, []);
  const state = useLoad(() => readSpend(campaign), [campaign]);
  const payee = (row: Spend) => row.agency_id ? agency(row.agency_id) : row.vendor ?? "—";
  return (
    <>
      <CrmPageHeader actions={<>{start.can.export && state.data?.length ? <Button disabled={busy} onClick={() => void run(() => saveExcel("spend", campaign, `Marketing spend ${start.today}`, [{ name: "Spend", head: ["Date", "For", "Campaign", "Activity", "Paid to", "Amount", "Paid on"], rows: state.data!.map((row) => [row.on, row.title, row.campaign, row.activity, payee(row), row.amount, row.paid_on]) }]))} variant="secondary"><FileSpreadsheet className="size-4" />Excel</Button> : null}{start.can.finance ? <Button onClick={() => setForm("new")}><Plus className="size-4" />Add spend</Button> : null}</>} title="Spend" />
      <Loaded state={campaigns}>{(list) => <>
        {list.length ? <div className="mb-4 sm:w-80"><Pick empty="All campaigns" label="Campaign" onChange={setCampaign} options={list.map((row) => ({ id: row.id, name: row.name, active: true }))} value={campaign} /></div> : null}
        <Loaded state={state}>{(rows) => { const spent = rows.reduce((total, row) => total + row.amount, 0); const paid = rows.filter((row) => row.paid_on).reduce((total, row) => total + row.amount, 0); const budget = list.find((row) => row.id === campaign)?.budget ?? null; return (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"><Tile danger={budget !== null && budget > 0 && spent > budget} label="Spent" value={rupees(spent)} />{campaign ? <Tile label="Budget" value={rupees(budget)} /> : null}<Tile label="Paid" value={rupees(paid)} /><Tile label="Still to pay" value={rupees(spent - paid)} /></div>
            {budget !== null && budget > 0 && spent > budget ? <p className="text-sm font-semibold text-danger">{rupees(spent - budget)} over the budget</p> : null}
            {rows.length ? <Rows action={start.can.finance ? (row) => row.paid_on ? null : <Mini disabled={busy} label={`Mark ${row.title} as paid today`} onClick={() => void run(() => saveMarketing("spend", row, { paid_on: start.today }), "Marked as paid")}>Mark as paid</Mini> : undefined} columns={[{ title: "For", show: (row: Spend) => row.title }, { title: "Campaign", show: (row) => <>{row.campaign ?? "No campaign"}{row.activity ? <span className="block text-xs text-task-text-muted">{row.activity}</span> : null}</> }, { title: "Paid to", show: payee }, { title: "Date", show: (row) => longDay(row.on) }, { title: "Amount", right: true, show: (row) => rupees(row.amount) }, { title: "Payment", show: (row) => row.paid_on ? <Pill tone="success">Paid {day(row.paid_on)}</Pill> : <Pill tone="warning">To pay</Pill> }]} onOpen={start.can.finance ? setForm : undefined} rows={rows} /> : <EmptyState title="No spend entered yet" />}
          </div>); }}</Loaded>
        {form ? <SpendForm campaigns={list} onClose={() => setForm(null)} preset={campaign} row={form === "new" ? null : form} /> : null}
      </>}</Loaded>
    </>
  );
}
function SpendForm({ row, preset, campaigns, onClose }: { row: Spend | null; preset: string | null; campaigns: readonly CampaignRow[]; onClose: () => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [campaign, setCampaign] = useState(row?.campaign_id ?? preset);
  const [activity, setActivity] = useState(row?.activity_id ?? null);
  const [agency, setAgency] = useState(row?.agency_id ?? null);
  const [vendor, setVendor] = useState(row?.vendor ?? "");
  const [title, setTitle] = useState(row?.title ?? "");
  const [amount, setAmount] = useState(row ? String(row.amount) : "");
  const [on, setOn] = useState(row?.on ?? start.today);
  const [paid, setPaid] = useState(row?.paid_on ?? "");
  const activities = useLoad(() => campaign && !row ? readCampaign(campaign).then((found) => found.activities) : Promise.resolve([]), [campaign, row]);
  const choose = (id: string | null) => { setActivity(id); const found = activities.data?.find((item) => item.id === id); if (found?.agency_id) setAgency(found.agency_id); };
  const save = () => void run(() => saveMarketing("spend", row, { ...(row ? {} : { campaign_id: campaign, activity_id: activity }), agency_id: agency, vendor, title, amount: toNumber(amount), on, paid_on: paid || null }), "Saved").then((ok) => { if (ok) onClose(); });
  return (
    <FormDrawer busy={busy} left={row ? <Mini danger onClick={() => void run(() => removeMarketing("spend", row.id), "Removed").then((ok) => { if (ok) onClose(); })}>Remove</Mini> : null} onClose={onClose} onSave={save} title={row ? "Change spend" : "Add spend"}>
      {row ? <p className="text-sm text-task-text-muted">{[row.campaign, row.activity].filter(Boolean).join(" · ")}</p> : <Two><Pick label="Campaign" onChange={(id) => { setCampaign(id); setActivity(null); }} options={campaigns.map((item) => ({ id: item.id, name: item.name, active: item.state !== "cancelled" }))} required value={campaign} />{campaign ? <Pick empty="Whole campaign" label="Activity" onChange={choose} options={(activities.data ?? []).map((item) => ({ id: item.id, name: item.name, active: true }))} value={activity} /> : null}</Two>}
      <Text label="What was it for?" onChange={setTitle} required value={title} />
      <Two><NumberInput label="Amount (₹)" onChange={setAmount} required value={amount} /><DateInput label="Date" max={start.today} onChange={setOn} required value={on} /></Two>
      <Two><AgencyPick onChange={setAgency} value={agency} />{agency ? null : <Text label="Or paid to" onChange={setVendor} value={vendor} />}</Two>
      <DateInput label="Paid on (leave empty until it is paid)" max={start.today} onChange={setPaid} value={paid} />
    </FormDrawer>
  );
}
