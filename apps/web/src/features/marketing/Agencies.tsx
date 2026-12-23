import { useState } from "react";
import { Mail, Phone, Plus } from "@/components/icons";
import { marketingCampaignPath, percent, type Agency } from "@jewelos/core/marketing";
import { readAgencies, saveMarketing } from "@jewelos/data/marketing/api";
import { Button } from "@/components/ui";
import { CrmPageHeader, Drawer, EmptyState, Panel, Pill } from "@/features/customers/crmUi";
import { FormDrawer, Loaded, Mini, Rows, Text, Tile, Two, day, useLoad, useMarket, useRun } from "./kit";

const onTime = (row: Agency) => { const value = percent(row.on_time, row.done); return value === null ? "—" : `${value}%`; };
/** Who works for us, and whether each one did what it promised, on time. */
export function Agencies() {
  const { start } = useMarket();
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<Agency | "new" | null>(null);
  const state = useLoad(readAgencies, []);
  return (
    <>
      <CrmPageHeader actions={start.can.manage ? <Button onClick={() => setForm("new")}><Plus className="size-4" />New agency</Button> : null} title="Agencies" />
      <Loaded state={state}>{(all) => { const busy = all.filter((row) => row.items > 0); const idle = all.filter((row) => !row.items); const shown = all.find((row) => row.id === open); return (
        <div className="space-y-6">
          {busy.length ? <Rows columns={[{ title: "Agency", show: (row: Agency) => row.name }, { title: "Promised", right: true, show: (row) => row.items }, { title: "Done", right: true, show: (row) => row.done }, { title: "On time", right: true, show: onTime }, { title: "Late now", right: true, show: (row) => row.late ? <span className="font-semibold text-danger">{row.late}</span> : 0 }, { title: "Less than promised", right: true, show: (row) => row.short }]} onOpen={(row) => setOpen(row.id)} rows={busy} /> : <EmptyState title="No agency has work yet" />}
          {idle.length ? <Panel count={idle.length} title="No work yet"><ul>{idle.map((row) => <li className="flex min-h-12 items-center gap-2 border-b border-task-border last:border-b-0" key={row.id}><button className="min-h-11 min-w-0 flex-1 text-left text-sm font-semibold underline-offset-2 hover:underline" onClick={() => setOpen(row.id)} type="button">{row.name}{row.services ? <span className="block text-[13px] font-normal text-task-text-muted">{row.services}</span> : null}</button>{row.ended ? <Pill tone="muted">Not working with us</Pill> : null}</li>)}</ul></Panel> : null}
          {shown ? <AgencyDrawer agency={shown} onClose={() => setOpen(null)} onEdit={() => setForm(shown)} /> : null}
          {form ? <AgencyForm onClose={() => setForm(null)} row={form === "new" ? null : form} /> : null}
        </div>); }}</Loaded>
    </>
  );
}
function AgencyDrawer({ agency, onClose, onEdit }: { agency: Agency; onClose: () => void; onEdit: () => void }) {
  const { start, go } = useMarket();
  return (
    <Drawer description={agency.services ?? undefined} onClose={onClose} title={agency.name} width="lg">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2 text-sm">{agency.contact_person ? <span className="font-semibold">{agency.contact_person}</span> : null}{agency.phone ? <a className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-gold-secondary hover:underline" href={`tel:${agency.phone.replace(/[^\d+]/g, "")}`}><Phone className="size-4" />{agency.phone}</a> : null}{agency.email ? <a className="inline-flex min-h-10 items-center gap-1.5 break-all font-semibold text-gold-secondary hover:underline" href={`mailto:${agency.email}`}><Mail className="size-4" />{agency.email}</a> : null}{start.can.manage ? <span className="ml-auto"><Mini onClick={onEdit}>Change</Mini></span> : null}</div>
        {agency.remarks ? <p className="whitespace-pre-line text-sm">{agency.remarks}</p> : null}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"><Tile label="Promised" value={agency.items} /><Tile label="Done" value={agency.done} /><Tile label="On time" value={onTime(agency)} /><Tile danger={agency.late > 0} label="Late now" value={agency.late} /></div>
        <Panel count={agency.open.length} title="Still to come">{agency.open.length ? <ul>{agency.open.map((item) => <li key={item.id}><button className="flex min-h-14 w-full items-center gap-3 border-b border-task-border py-2 text-left hover:bg-task-muted/60" onClick={() => go(marketingCampaignPath(item.id))} type="button"><span className="min-w-0 flex-1 text-sm"><span className="block break-words font-semibold">{item.name}</span><span className="block text-[13px] text-task-text-muted">{item.activity} · {item.campaign}</span></span><span className={item.late ? "text-[13px] font-semibold text-danger" : "text-[13px] text-task-text-muted"}>{item.late ? "Late, " : ""}{day(item.due_on)}</span></button></li>)}</ul> : <p className="text-sm text-task-text-muted">Nothing is open.</p>}</Panel>
      </div>
    </Drawer>
  );
}
function AgencyForm({ row, onClose }: { row: Agency | null; onClose: () => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [value, setValue] = useState({ name: row?.name ?? "", services: row?.services ?? "", contact_person: row?.contact_person ?? "", phone: row?.phone ?? "", email: row?.email ?? "", remarks: row?.remarks ?? "", ended: row?.ended ?? false });
  const set = (next: Partial<typeof value>) => setValue((old) => ({ ...old, ...next }));
  const { remarks, ...rest } = value;
  return (
    <FormDrawer busy={busy} onClose={onClose} onSave={() => void run(() => saveMarketing("agency", row, { ...rest, ...(start.sees_money ? { remarks } : {}) }), "Saved").then((ok) => { if (ok) onClose(); })} title={row ? "Change agency" : "New agency"}>
      <Text label="Name" onChange={(name) => set({ name })} required value={value.name} />
      <Text label="What they do for us" onChange={(services) => set({ services })} value={value.services} />
      <Text label="Contact person" onChange={(contact_person) => set({ contact_person })} value={value.contact_person} />
      <Two><Text label="Phone" onChange={(phone) => set({ phone })} type="tel" value={value.phone} /><Text label="Email" onChange={(email) => set({ email })} type="email" value={value.email} /></Two>
      {start.sees_money ? <Text label="Note" long onChange={(text) => set({ remarks: text })} value={value.remarks} /> : null}
      {row ? <label className="flex min-h-11 items-center gap-2.5 text-sm"><input checked={value.ended} className="size-5 accent-gold" onChange={(event) => set({ ended: event.target.checked })} type="checkbox" />We no longer work with them</label> : null}
    </FormDrawer>
  );
}
