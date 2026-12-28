import { useEffect, useState } from "react";
import { BellRinging, Repeat, Search, ShoppingBag, Store } from "@/components/icons";
import { CRM_STORE_PATHS, EMPTY_CUSTOMER_LIST_FILTERS, crmCustomerPath, daysAgoLabel, type CrmStore, type CustomerListRow, type CustomerSegment } from "@jewelos/core";
import { isCrmV2Merged, loadCrmV2Client360, loadCrmV2Timeline, type CrmV2Client360, type CrmV2TimelineEntry } from "@jewelos/data/customers/crmV2";
import { Button } from "@/components/ui";
import { Avatar, Card, Chip, CountTile, TimelineRow } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";
import { loadCrmNotBought, loadCrmPurchaseShifted, loadCrmWalkinList } from "@/features/crm/api";
import { ReadState, formatPhone, useDebounced, useServerRead } from "@/features/crm/CrmShared";
import { CUSTOMER_LIST_PAGE_SIZE, loadCustomerList } from "@/features/customers/api";
import { EmptyState, ErrorPanel, Pager, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { channelLabel, formatDate } from "@/features/customers/format";
import { ClientFacts, ClientHead, dueLabel } from "./ClientHead";
import { FollowUpDrawer, RemarkDrawer } from "./Client360Actions";
import { KeptOutTag } from "@/features/customers/KeptOutTag";

/** The earliest due first within the page; the server decides which clients are due. */
export function byDue(rows: readonly CustomerListRow[]): CustomerListRow[] {
  return [...rows].sort((a, b) => (a.next_follow_up_at ?? "9").localeCompare(b.next_follow_up_at ?? "9"));
}

/**
 * Follow-ups (premium design): the clients of this CRM whose follow-up is due today or earlier, from the same read as
 * the Client Database's "Follow-up due" filter. On a wide screen the client chosen opens beside the list; nobody is
 * opened by itself, because every client opened is counted (migration 0558).
 */
export function CrmFollowUpsView({ store, navigate }: { store: CrmStore; navigate: (to: string) => void }) {
  const wide = useMediaQuery("(min-width: 1180px)");
  const [text, setText] = useState("");
  const query = useDebounced(text.trim());
  const [segment, setSegment] = useState<CustomerSegment | "">("");
  const [page, setPage] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => { setPage(0); }, [query, segment]);
  const read = useServerRead(() => loadCustomerList({ ...EMPTY_CUSTOMER_LIST_FILTERS, followUpDue: true, showKeptOut: true, sort: "least_recent", query, segment }, page, store === "v2" ? "v2" : "main"), [query, segment, page, store]);
  const data = read.data;
  // The other counts are optional: a tile without its number is left out.
  const walkins = useServerRead(async () => (await loadCrmWalkinList({ period: "today", status: "all" }, 0)).counts.all, [store]).data;
  const notBought = useServerRead(async () => (await loadCrmNotBought({ status: "open" }, 0)).counts.open, [store]).data;
  const shifted = useServerRead(async () => (await loadCrmPurchaseShifted({ destination: null }, 0)).total, [store]).data;
  const paths = CRM_STORE_PATHS[store];
  const open = (code: string) => wide ? setChosen(code) : navigate(crmCustomerPath(code));
  return (
    <div className="space-y-4">
      <PageTitle>Follow-ups</PageTitle>
      <div className="scroll-x no-scrollbar -mx-4 flex gap-3 px-4 py-1 sm:mx-0 sm:grid sm:grid-cols-4 sm:px-0 [&>*]:max-sm:min-w-[10.5rem]">
        <CountTile icon={BellRinging} label="Follow-ups due" selected tone="rose" value={data ? data.total.toLocaleString("en-IN") : "…"} />
        {typeof notBought === "number" ? <CountTile icon={ShoppingBag} label="Not bought, open" onClick={() => navigate(paths.notBought)} tone="amber" value={notBought.toLocaleString("en-IN")} /> : null}
        {typeof walkins === "number" ? <CountTile icon={Store} label="Walk-ins today" onClick={() => navigate(paths.walkin)} tone="gold" value={walkins.toLocaleString("en-IN")} /> : null}
        {typeof shifted === "number" ? <CountTile icon={Repeat} label="Purchase shifted" onClick={() => navigate(paths.purchaseShifted)} tone="slate" value={shifted.toLocaleString("en-IN")} /> : null}
      </div>
      <div className={cn("grid items-start gap-4", wide && "grid-cols-[minmax(0,1fr)_23rem]")}>
        <Card>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-[1.0625rem] font-extrabold tracking-[-0.02em] text-task-text max-sm:hidden">Follow-ups</h2>
            <label className="relative min-w-0 flex-1 basis-52 sm:max-w-xs"><Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-task-text-muted" /><input aria-label="Search follow-ups" className="field min-h-11 rounded-full pl-10" onChange={(event) => setText(event.target.value)} placeholder={`Name, number or ${store === "v2" ? "MKV" : "MKC"} code`} type="search" value={text} /></label>
            <Segmented<CustomerSegment | ""> label="Type" onChange={setSegment} options={[{ value: "", label: "All" }, { value: "buyer", label: "Clients" }, { value: "lead", label: "Leads" }]} value={segment} />
          </div>
          <ReadState error={read.error} hasData={!!data} label="Loading follow-ups" loading={read.loading} onRetry={read.reload}>
            {data && !data.rows.length ? <EmptyState title={query || segment ? "Nobody matches" : "No follow-ups due"} /> : null}
            {data?.rows.length ? <div aria-hidden className="hidden grid-cols-[minmax(0,2.2fr)_5rem_minmax(0,1fr)_minmax(0,1fr)_7.5rem] gap-3 px-2 pb-1.5 text-[13px] font-semibold text-task-text-muted md:grid"><span>Client</span><span>Type</span><span>Place</span><span>Last met</span><span className="text-right">Next</span></div> : null}
            <ul className="-mx-2 max-md:divide-y max-md:divide-task-border/70">{byDue(data?.rows ?? []).map((row) => {
              const due = row.next_follow_up_at ? dueLabel(row.next_follow_up_at) : null;
              const met = row.last_contacted_at ? daysAgoLabel(row.last_contacted_at) ?? formatDate(row.last_contacted_at) : "Never";
              const place = row.place ?? row.city;
              const name = row.primary_name ?? row.client_code;
              const type = row.segment === "buyer" ? "Client" : "Lead";
              return <li key={row.client_id}><button aria-pressed={wide ? chosen === row.client_code : undefined} className={cn("grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl px-2 py-2 text-left md:grid-cols-[minmax(0,2.2fr)_5rem_minmax(0,1fr)_minmax(0,1fr)_7.5rem]", wide && chosen === row.client_code ? "bg-tint-gold" : "hover:bg-task-muted")} onClick={() => open(row.client_code)} type="button">
                <span className="flex min-w-0 items-center gap-3"><Avatar name={name} size={44} /><span className="min-w-0"><span className="block break-words text-[15px] font-bold leading-5 text-task-text">{name}<KeptOutTag className="ml-1.5 align-middle" code={row.client_code} /></span><span className="block truncate text-[13px] text-task-text-muted"><span className="md:hidden">{[type, place].filter(Boolean).join(", ")}</span><span className="max-md:hidden">{[row.primary_phone ? formatPhone(row.primary_phone) : null, row.client_code].filter(Boolean).join(", ")}</span></span></span></span>
                <span className="max-md:hidden"><Chip tone={type === "Client" ? "green" : "slate"}>{type}</Chip></span>
                <span className="truncate text-sm text-task-text max-md:hidden">{place ?? ""}</span>
                <span className="truncate text-sm text-task-text-muted max-md:hidden">{met}</span>
                <span className={cn("text-right text-sm font-bold", due?.late ? "text-danger" : "text-task-text")}>{due?.text ?? ""}</span>
              </button></li>;
            })}</ul>
            <Pager label="Follow-up pages" loading={read.loading} onPage={setPage} page={page} size={CUSTOMER_LIST_PAGE_SIZE} total={data?.total ?? 0} />
          </ReadState>
        </Card>
        {wide ? chosen ? <ClientPanel clientCode={chosen} key={chosen} navigate={navigate} onChanged={read.reload} /> : <Card><EmptyState title="Choose a client">Their details and last contacts show here.</EmptyState></Card> : null}
      </div>
    </div>
  );
}

const ENTRY: Readonly<Record<string, Readonly<{ icon: typeof Store; tone: "rose" | "green" | "gold" | "slate" }>>> = {
  visit: { icon: Store, tone: "rose" }, purchase: { icon: ShoppingBag, tone: "gold" }, call: { icon: BellRinging, tone: "green" },
};

/** The client beside the list: who, what to do, four facts and the newest contacts. */
function ClientPanel({ clientCode, navigate, onChanged }: { clientCode: string; navigate: (to: string) => void; onChanged: () => void }) {
  const [drawer, setDrawer] = useState<"follow_up" | "remark" | null>(null);
  const read = useServerRead(() => loadCrmV2Client360(clientCode), [clientCode]);
  const recent = useServerRead(async () => (await loadCrmV2Timeline(clientCode, { order: "newest" }, 0)).entries.slice(0, 3), [clientCode]).data as readonly CrmV2TimelineEntry[] | null;
  const merged = read.data && isCrmV2Merged(read.data) ? read.data.merged_into : null;
  if (merged) return <Card><EmptyState action={<Button onClick={() => navigate(crmCustomerPath(merged))}>Open {merged}</Button>} title="This client was merged" /></Card>;
  const data = read.data as CrmV2Client360 | null;
  if (read.error && !data) return <Card><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></Card>;
  if (!data) return <Card><SkeletonRows label="Loading the client" rows={6} /></Card>;
  const name = data.client.name ?? clientCode;
  const done = () => { read.reload(); onChanged(); };
  return (
    <aside aria-label="Client chosen" className="ds-card client-glow sticky top-20 p-5">
      <ClientHead data={data} navigate={navigate} onFollowUp={() => setDrawer("follow_up")} onRemark={() => setDrawer("remark")} />
      <ClientFacts className="mt-5 border-y border-task-border py-4" data={data} />
      <div className="pt-4">{(recent ?? []).map((entry, index) => {
        const look = ENTRY[entry.kind ?? "other"] ?? { icon: BellRinging, tone: "slate" as const };
        return <TimelineRow icon={look.icon} key={entry.interaction_id} last={index === (recent?.length ?? 0) - 1} meta={entry.date_given === false ? "" : formatDate(entry.occurred_at)} title={entry.outcome ?? channelLabel(entry.channel)} tone={look.tone}>{[entry.branch, entry.staff ? `with ${entry.staff}` : null].filter(Boolean).join(", ")}</TimelineRow>;
      })}</div>
      <Button className="mt-4 min-h-11 w-full rounded-2xl" onClick={() => navigate(crmCustomerPath(clientCode))} type="button" variant="secondary">Open Client 360</Button>
      {drawer === "follow_up" ? <FollowUpDrawer clientCode={clientCode} clientName={name} onClose={() => setDrawer(null)} onDone={done} /> : null}
      {drawer === "remark" ? <RemarkDrawer clientCode={clientCode} clientName={name} onClose={() => setDrawer(null)} onDone={done} /> : null}
    </aside>
  );
}
