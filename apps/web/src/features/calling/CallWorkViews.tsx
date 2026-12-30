import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown, Fire, MessageCircle, MessageSquareText, Phone, PhoneCall, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, Play, Plus, SkipForward, Store, UserPlus, WhatsApp } from "@/components/icons";
import {
  callDurationLabel, callPartyName, crmCustomerPath, crmStoreOfClient, dialableNumber,
  type CallAllocation, type CallAllocations, type CallFilters, type CallFollowUps, type CallFollowUpWhen, type CallListItem, type CallOptions, type CallRecord,
} from "@jewelos/core";
import {
  callRecordingPlayUrl, deleteCalls, dialNumber, loadCallAllocations, loadCallFollowUps, loadCallLog, makeCallClient, skipCallListItem,
} from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { Avatar, Card, Chip, TONE, type Tone } from "@/components/kit";
import { useClassicFrame } from "@/components/shell/sectionChrome";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Drawer, EmptyState, ErrorPanel, Pager, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { channelLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { indiaDaysAgo, indiaToday, useDebounced, useServerRead } from "@/features/crm/CrmShared";
import { AddCallsDrawer } from "./AddCallsDrawer";
import { AfterCallSheet } from "./AfterCallSheet";
import { CalledToday, CallsByHour, MyDay, dueShort } from "./CallDay";
import { openCallSheet, placeCall, showSheetInline, useCallSession } from "./callSession";
import { WhatsAppMessage } from "./WhatsAppButtons";
import { KeptOutTag } from "@/features/customers/KeptOutTag";

/*
 * Calls, the work screens (redesign 2026-12-22, owner: clean, no cards, filters where they are needed, easy for people
 * new to software). One pattern everywhere: a toolbar of filters, then a flat list of rows separated by hairlines;
 * each row is the person, one line of facts and its actions on the right. Details open in place.
 */

const PAGE = 50;

// ---------------------------------------------------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------------------------------------------------

/** Filters above a list: they wrap on a phone, one line on a computer. */
export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

/** A compact dropdown filter with its name read out but not shown. */
export function Filter<T extends string>({ label, value, onChange, options, className }: {
  label: string; value: T; onChange: (value: T) => void; options: readonly Readonly<{ value: T; label: string }>[]; className?: string;
}) {
  return (
    <select aria-label={label} className={cn("field h-11 min-w-[6.5rem] flex-1 rounded-full py-0 text-sm font-semibold sm:h-10 sm:w-auto sm:flex-none", className)} onChange={(event) => onChange(event.target.value as T)} value={value}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

/** A small heading over a list, with how many. */
export function ListHeading({ children, count, action }: { children: ReactNode; count?: number; action?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-2 px-1 pb-2 pt-5">
      <h2 className="text-[1.0625rem] font-extrabold tracking-[-0.02em] text-task-text">{children}{count !== undefined ? <span className="ml-2 text-sm font-semibold tabular-nums tracking-normal text-task-text-muted">{count}</span> : null}</h2>
      {action}
    </div>
  );
}

/** Rows in a white card, separated by hairlines. */
function Rows({ children, label, pairs = false }: { children: ReactNode; label: string; /** Two beside each other, where the list has the page to itself. */ pairs?: boolean }) {
  return <ul aria-label={label} className={cn("ds-card divide-y divide-task-border/70 px-3 py-1 sm:px-4", pairs && "grid grid-cols-2 gap-x-10 [&>li:nth-child(2)]:!border-t-0")}>{children}</ul>;
}

const KIND_TONE: Readonly<Record<string, Tone>> = { hot: "rose", call_later: "amber", retry: "amber", not_bought: "gold" };
/** What is promised to the client next, as a small chip: Hot, Call later, Retry. */
export function NextChip({ item }: { item: CallListItem }) {
  if (!item.open_follow_up) return null;
  const kind = item.open_follow_up.kind;
  return <Chip tone={KIND_TONE[kind] ?? "slate"} {...(kind === "hot" ? { icon: Fire } : {})}>{followUpLabel(kind)}</Chip>;
}

/** The client to call next, large and dark, with the call buttons. */
export function NextCall({ item, position, busy, onCall, onSkip, onOpen }: {
  item: CallAllocation; position: string; busy: boolean; onCall: (channel: "phone" | "whatsapp") => void; onSkip?: (() => void) | undefined; onOpen?: (() => void) | undefined;
}) {
  const name = item.client.name ?? item.client.code;
  const last = item.recent?.[0];
  const note = item.open_follow_up?.reason ?? (last ? [last.outcome, last.notes].filter(Boolean).join(": ") : "");
  const side = "flex min-h-[3.75rem] items-center justify-center gap-2 rounded-2xl bg-hero-text/15 px-4 text-[15px] font-bold text-hero-text hover:bg-hero-text/25 disabled:opacity-50 max-sm:w-[3.75rem] max-sm:px-0";
  return (
    <section className="hero-card-green rounded-[26px] p-5 sm:p-6" data-testid="next-call">
      <div className="flex min-h-6 items-center justify-between gap-2"><p className="text-sm text-hero-muted">{position}</p><NextChip item={item} /></div>
      <div className="mt-2.5 flex items-center gap-4">
        <Avatar className="max-sm:!size-16" name={name} size={84} />
        <div className="min-w-0 flex-1">
          <p className="break-words text-[1.375rem] font-extrabold leading-7 tracking-[-0.02em] sm:text-[1.75rem] sm:leading-9">{onOpen ? <button className="text-left hover:underline" onClick={onOpen} type="button">{name}</button> : name}<KeptOutTag className="ml-2 align-middle" code={item.client.code} /></p>
          <p className="break-words text-sm text-hero-muted sm:text-base">{[item.client.phone, item.client.code, item.client.city].filter(Boolean).join(", ")}</p>
        </div>
      </div>
      <p className="mt-3 line-clamp-3 break-words text-[15px] leading-[1.375rem]">{[item.offer?.name, note || (item.attempts ? item.last_outcome_label ?? "Tried" : "Not called yet")].filter(Boolean).join(". ")}</p>
      <div className="mt-4 flex gap-2.5">
        <button aria-label={`Call ${name}`} className="flex min-h-[3.75rem] flex-1 items-center justify-center gap-2.5 rounded-2xl bg-hero-green px-4 text-lg font-extrabold text-hero-on-green hover:brightness-105 disabled:opacity-50" disabled={busy} onClick={() => onCall("phone")} type="button"><PhoneCall aria-hidden size={24} weight="fill" />{busy ? "Calling…" : "Call"}</button>
        <button aria-label={`WhatsApp call ${name}`} className={side} disabled={busy} onClick={() => onCall("whatsapp")} type="button"><WhatsApp aria-hidden size={24} weight="fill" /><span className="max-sm:sr-only">WhatsApp</span></button>
        {onSkip ? <button aria-label={`Skip ${name}`} className={side} disabled={busy} onClick={onSkip} type="button"><SkipForward aria-hidden size={22} weight="fill" /><span className="max-sm:sr-only">Skip</span></button> : null}
      </div>
    </section>
  );
}

/** What was said before, newest first. */
function Earlier({ item }: { item: CallAllocation }) {
  const recent = item.recent ?? [];
  if (!recent.length) return null;
  return (
    <Card title={`Earlier with ${(item.client.name ?? item.client.code).split(" ")[0]}`}>
      <ul className="space-y-3">{recent.map((contact, index) => {
        const channel = contact.channel;
        const Icon = channel.includes("whatsapp") ? WhatsApp : /call|phone/.test(channel) ? PhoneCall : /store|walk|visit/.test(channel) ? Store : MessageSquareText;
        return <li className="flex gap-3" key={`${contact.occurred_at}-${index}`}>
          <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-xl", TONE[Icon === Store ? "gold" : Icon === MessageSquareText ? "slate" : "green"])}><Icon size={21} weight="duotone" /></span>
          <span className="min-w-0"><span className="block break-words text-[15px] font-bold leading-5 text-task-text">{contact.outcome ?? channelLabel(channel)}</span>
            <span className="block break-words text-[13px] text-task-text-muted">{[formatDate(contact.occurred_at), contact.staff ? `with ${contact.staff}` : null].filter(Boolean).join(", ")}</span>
            {contact.notes ? <span className="mt-0.5 block line-clamp-2 break-words text-[13px] text-task-text">{contact.notes}</span> : null}</span>
        </li>;
      })}</ul>
    </Card>
  );
}

/** Call (the phone's own dialler), WhatsApp call and WhatsApp message: three choices, side by side. */
function ContactActions({ name, busy, onCall, onWhatsApp, onMessage }: { name: string; busy: boolean; onCall: () => void; onWhatsApp: () => void; onMessage: () => void }) {
  const ghost = "grid size-11 place-items-center rounded-full text-task-text-muted hover:bg-task-muted hover:text-task-text disabled:opacity-50";
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <button aria-label={`WhatsApp message ${name}`} className={cn(ghost, "max-sm:hidden")} disabled={busy} onClick={onMessage} title="WhatsApp message" type="button"><MessageSquareText aria-hidden size={21} /></button>
      <button aria-label={`WhatsApp call ${name}`} className={ghost} disabled={busy} onClick={onWhatsApp} title="WhatsApp call" type="button"><MessageCircle aria-hidden size={21} /></button>
      <button aria-label={`Call ${name}`} className="ml-0.5 grid size-11 place-items-center rounded-full bg-tint-green text-tint-green-ink hover:brightness-95 disabled:opacity-50" disabled={busy} onClick={onCall} title="Call" type="button">
        <Phone aria-hidden size={21} weight="fill" />
      </button>
    </div>
  );
}

type MessageTarget = Readonly<{ code: string; name: string | null; offer: string | null }>;

/** "WhatsApp message": written here, kept on the client's Timeline and opened in WhatsApp to send. */
function MessageDrawer({ target, onClose }: { target: MessageTarget; onClose: () => void }) {
  return (
    <Drawer description={target.name ?? target.code} onClose={onClose} title="WhatsApp message">
      <WhatsAppMessage clientCode={target.code} clientName={target.name} offer={target.offer} startOpen />
    </Drawer>
  );
}

const meta = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");

// ---------------------------------------------------------------------------------------------------------------------
// Allocations: the clients given to the person to call. A client leaves as soon as it is called.
// ---------------------------------------------------------------------------------------------------------------------
export function CallAllocationsView({ navigate, options }: { navigate: (to: string) => void; options: CallOptions }) {
  const session = useCallSession();
  const [text, setText] = useState("");
  const q = useDebounced(text.trim());
  const [list, setList] = useState("");
  const [offer, setOffer] = useState("");
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<MessageTarget | null>(null);
  useEffect(() => { setPage(0); }, [q, list, offer]);
  const read = useServerRead(() => loadCallAllocations({ q: q || undefined, list: list || undefined, offer: offer || undefined }, page * PAGE, PAGE),
    [q, list, offer, page, session.round, session.sheet?.callId ?? null]);
  const data = read.data as CallAllocations | null;
  // On a wide screen the page works like a calling desk: the list, the client chosen, and the sheet of the call just made.
  const wide = useMediaQuery("(min-width: 1180px)") && useClassicFrame();
  useEffect(() => { showSheetInline(wide); return () => showSheetInline(false); }, [wide]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [calledItem, setCalledItem] = useState<CallAllocation | null>(null);
  const current = (session.sheet && calledItem?.client.code === session.sheet.clientCode ? calledItem : null) ?? data?.rows.find((item) => item.id === chosen) ?? data?.rows[0] ?? null;
  // Nobody to call and no call being filled in: there is nothing to put in the middle, so the list takes its room (owner 2026-12-30).
  const middle = wide && !!(current || session.sheet);
  const sheetRef = useRef<HTMLDivElement>(null);
  const sheetCall = wide ? session.sheet?.callId ?? null : null;
  // "Fill in" far down a long list opens the sheet at the top of the page: go to it.
  useEffect(() => { const box = sheetCall ? sheetRef.current : null; if (box && box.getBoundingClientRect().top < 0) box.scrollIntoView?.({ block: "start" }); }, [sheetCall]);
  const unsaved = (data?.unsaved ?? []).flatMap((item) => item.client ? [{ item, client: item.client }] : []);

  const call = async (item: CallAllocation, channel: "phone" | "whatsapp") => {
    setBusy(item.id); setError(null); setCalledItem(item);
    try { await placeCall({ clientCode: item.client.code, clientName: item.client.name, listItemId: item.id, fromQueue: true, channel }); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(null); read.reload(); }
  };
  const skip = async (item: CallListItem) => {
    setBusy(item.id); setError(null);
    try { await skipCallListItem(item.id); read.reload(); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(null); }
  };

  return (
    <div data-testid="calls-allocations">
      <Toolbar>
        <input aria-label="Search" className="field h-11 w-full rounded-full py-0 text-sm sm:h-10 sm:w-72" onChange={(event) => setText(event.target.value)} placeholder="Search name, Client ID or number" type="search" value={text} />
        {data && data.lists.length > 1 ? (
          <Filter label="List" onChange={setList} options={[{ value: "", label: "All lists" }, ...data.lists.map((item) => ({ value: item.id, label: `${item.name} (${item.pending})` }))]} value={list} />
        ) : null}
        {options.offers?.length ? <Filter label="Offer" onChange={setOffer} options={[{ value: "", label: "All offers" }, ...options.offers.map((item) => ({ value: item.id, label: item.name }))]} value={offer} /> : null}
      </Toolbar>
      {error ? <div className="mt-3"><ErrorPanel message={error} /></div> : null}
      {read.error && !data ? <div className="mt-3"><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></div>
        : !data ? <div className="mt-3"><SkeletonRows label="Loading your clients" rows={6} /></div> : (
        <>
          <div className={cn(wide && "mt-4 grid items-start gap-4", wide && (middle ? "grid-cols-[minmax(17rem,21rem)_minmax(0,1fr)_minmax(15rem,18rem)]" : "grid-cols-[minmax(0,1fr)_minmax(15rem,18rem)]"))}>
            <div className="min-w-0">
              {unsaved.length ? (
                <div className={cn(wide && "mb-4 [&>div]:pt-0")}>
                  <ListHeading count={unsaved.length}>To fill in</ListHeading>
                  <Rows label="Calls to fill in" pairs={wide && !middle}>
                    {unsaved.map(({ item, client }) => (
                      <li className="flex items-center gap-3 py-2.5" key={item.id}>
                        <CallIcon call={item} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-bold text-task-text">{client.name ?? client.code}</span>
                          <span className="block truncate text-[13px] text-task-text-muted">{meta(formatDateTime(item.started_at ?? item.dialed_at), item.device_outcome, item.offer?.name)}</span>
                        </span>
                        <Button className="min-h-11 rounded-full bg-tint-gold px-3.5 text-tint-gold-ink" onClick={() => openCallSheet({ callId: item.id, store: crmStoreOfClient(client.code), clientCode: client.code, clientName: client.name, fromQueue: false })} type="button" variant="ghost">Fill in</Button>
                      </li>
                    ))}
                  </Rows>
                </div>
              ) : null}
              {wide ? (
                <Card action={<Chip tone="green">{data.total} left</Chip>} title="To call">
                  <CalledToday left={data.total} round={session.round + (session.sheet ? 1 : 0)} />
                  {!data.rows.length ? <EmptyState title={q || list || offer ? "No clients match" : "No clients to call"} /> : <ul aria-label="Clients to call" className="-mx-2 mt-2">{data.rows.map((item) => {
                    const selected = item.id === current?.id;
                    return <li key={item.id}><button aria-pressed={selected} className={cn("flex min-h-16 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left", selected ? "bg-tint-gold" : "hover:bg-task-muted")} onClick={() => setChosen(item.id)} type="button">
                      <Avatar name={item.client.name ?? item.client.code} size={42} />
                      <span className="min-w-0 flex-1"><span className={cn("block truncate text-[15px] font-bold", selected ? "text-tint-gold-ink" : "text-task-text")}>{item.client.name ?? item.client.code}</span><span className={cn("block truncate text-[13px]", selected ? "text-tint-gold-ink" : item.open_follow_up && Date.parse(item.open_follow_up.due_at) < Date.now() ? "text-danger" : "text-task-text-muted")}>{item.open_follow_up ? dueShort(item.open_follow_up.due_at) : item.attempts ? `Tried ${item.attempts === 1 ? "once" : `${item.attempts} times`}` : "Not called yet"}</span></span>
                      <NextChip item={item} />
                    </button></li>;
                  })}</ul>}
                </Card>
              ) : (
                <>
                  <ListHeading count={data.total}>To call</ListHeading>
                  {!data.rows.length ? <EmptyState title={q || list || offer ? "No clients match" : "No clients to call"} /> : (
                    <Rows label="Clients to call">
                      {data.rows.map((item) => <AllocationRow busy={busy === item.id} canOpen={!!options.can_open_clients} item={item} key={item.id} navigate={navigate}
                        onCall={(channel) => void call(item, channel)} onMessage={() => setMessage({ code: item.client.code, name: item.client.name, offer: item.offer?.name ?? null })} onSkip={() => void skip(item)} />)}
                    </Rows>
                  )}
                </>
              )}
            </div>
            {middle ? (
              <div className={cn("min-w-0 space-y-4", !current && "sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto overscroll-contain rounded-3xl")} data-testid="calls-desk-middle">
                {current ? <NextCall busy={busy === current.id} item={current} onCall={(channel) => void call(current, channel)} onOpen={options.can_open_clients ? () => navigate(crmCustomerPath(current.client.code)) : undefined} onSkip={() => void skip(current)} position={[current.list_name, current.added_by_name ? `given by ${current.added_by_name}` : null].filter(Boolean).join(", ")} /> : null}
                {session.sheet ? <div className="scroll-mt-24" ref={sheetRef}><AfterCallSheet inline key={session.sheet.callId} target={session.sheet} /></div> : null}
                {current ? <Card action={<Button className="rounded-full" onClick={() => setMessage({ code: current.client.code, name: current.client.name, offer: current.offer?.name ?? null })} type="button" variant="ghost"><MessageSquareText aria-hidden size={18} />WhatsApp message</Button>} title="About the client"><ClientBrief item={current} withRecent={false} /></Card> : null}
              </div>
            ) : null}
            {wide ? <aside className="min-w-0 space-y-4"><MyDay round={session.round + (session.sheet ? 1 : 0)} /><CallsByHour me={options.me} round={session.round + (session.sheet ? 1 : 0)} />{current ? <Earlier item={current} /> : null}</aside> : null}
          </div>
          <Pager label="Allocation pages" loading={read.loading} onPage={setPage} page={page} size={PAGE} total={data.total} />
        </>
      )}
      {message ? <MessageDrawer onClose={() => setMessage(null)} target={message} /> : null}
    </div>
  );
}

function AllocationRow({ item, busy, canOpen, navigate, onCall, onMessage, onSkip }: {
  item: CallAllocation; busy: boolean; canOpen: boolean; navigate: (to: string) => void; onCall: (channel: "phone" | "whatsapp") => void; onMessage: () => void; onSkip: () => void;
}) {
  const [open, setOpen] = useState(false);
  const name = item.client.name ?? item.client.code;
  return (
    <li className="py-2.5" data-testid="allocation">
      <div className="flex items-center gap-3">
        <Avatar name={item.client.name ?? item.client.code} size={44} />
        <button aria-expanded={open} className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)} type="button">
          <span className="flex items-center gap-1">
            <span className="truncate text-[15px] font-bold text-task-text">{name}</span><KeptOutTag code={item.client.code} />
            <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </span>
          <span className="block truncate text-[13px] text-task-text-muted">
            {item.offer ? <span className="font-semibold text-gold-secondary">{item.offer.name} · </span> : null}
            {meta(item.attempts ? item.last_outcome_label ?? "Tried" : "Not called yet", item.list_name, formatDate(item.added_at))}
          </span>
        </button>
        <span className="max-sm:hidden"><NextChip item={item} /></span>
        <ContactActions busy={busy} name={name} onCall={() => onCall("phone")} onMessage={onMessage} onWhatsApp={() => onCall("whatsapp")} />
      </div>
      {open ? (
        <div className="ml-14 mt-2 space-y-2">
          {item.open_follow_up ? <p className="text-sm text-task-text">{followUpLabel(item.open_follow_up.kind)} due {formatDate(item.open_follow_up.due_at)}{item.open_follow_up.reason ? `: ${item.open_follow_up.reason}` : ""}</p> : null}
          <ClientBrief item={item} />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
            {canOpen ? <button className="font-semibold text-gold-secondary hover:underline" onClick={() => navigate(crmCustomerPath(item.client.code))} type="button">Open client</button> : null}
            <button className="min-h-11 font-semibold text-task-text sm:hidden" disabled={busy} onClick={onMessage} type="button">WhatsApp message</button>
            <button className="text-task-text-muted hover:text-task-text disabled:opacity-50" disabled={busy} onClick={onSkip} type="button">Skip</button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** What the client database knows, so the caller knows who they are calling. */
function ClientBrief({ item, withRecent = true }: { item: CallAllocation; withRecent?: boolean }) {
  const client = item.client;
  const facts: [string, string][] = [];
  facts.push(["Client ID", client.code + (client.city ? `, ${client.city}` : "")]);
  if (item.added_by_name) facts.push(["Given by", item.added_by_name]);
  if (client.first_seen_at) facts.push(["Client since", formatDate(client.first_seen_at)]);
  if (client.first_source) facts.push(["Came from", client.first_source]);
  if (client.last_purchase_at) facts.push(["Last purchase", formatDate(client.last_purchase_at)]);
  if (client.birthday) facts.push(["Birthday", client.birthday]);
  if (client.anniversary) facts.push(["Anniversary", client.anniversary]);
  if (client.occupation) facts.push(["Occupation", client.occupation]);
  if (client.communication_preference) facts.push(["Prefers", client.communication_preference]);
  return (
    <div className="space-y-2" data-testid="calls-next-brief">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
        {facts.map(([label, value]) => <div className="min-w-0" key={label}><dt className="text-xs text-task-text-muted">{label}</dt><dd className="truncate text-task-text">{value}</dd></div>)}
      </dl>
      {withRecent && item.recent?.length ? (
        <ul className="space-y-1 text-sm">
          {item.recent.map((contact, index) => (
            <li className="text-task-text" key={`${contact.occurred_at}-${index}`}>
              <span className="text-xs text-task-text-muted">{meta(formatDate(contact.occurred_at), channelLabel(contact.channel), contact.staff)}</span>
              {contact.outcome || contact.notes ? <span className="block line-clamp-2">{[contact.outcome, contact.notes].filter(Boolean).join(": ")}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Call log: every call, like the phone's own call history, by day.
// ---------------------------------------------------------------------------------------------------------------------
type LogKind = "all" | "outbound" | "inbound" | "missed" | "rejected" | "whatsapp" | "unsaved";
const LOG_KINDS: readonly Readonly<{ value: LogKind; label: string }>[] = [
  { value: "all", label: "All calls" }, { value: "outbound", label: "Outgoing" }, { value: "inbound", label: "Incoming" },
  { value: "missed", label: "Missed" }, { value: "rejected", label: "Rejected" }, { value: "whatsapp", label: "WhatsApp" }, { value: "unsaved", label: "To fill in" },
];
const LOG_DAYS = [{ value: "0", label: "Today" }, { value: "6", label: "Last 7 days" }, { value: "29", label: "Last 30 days" }, { value: "89", label: "Last 90 days" }] as const;

export function CallIcon({ call }: { call: CallRecord }) {
  const missed = call.direction === "inbound" && call.answered !== true && call.status !== "dialing";
  const Icon = call.rejected ? PhoneOff : missed ? PhoneMissed : call.direction === "inbound" ? PhoneIncoming : PhoneOutgoing;
  const label = call.rejected ? "Rejected" : missed ? "Missed" : call.direction === "inbound" ? "Incoming" : "Outgoing";
  return (
    <span className={cn("grid size-11 shrink-0 place-items-center rounded-full", missed ? "bg-tint-rose text-tint-rose-ink" : call.direction === "inbound" ? "bg-tint-green text-tint-green-ink" : "bg-tint-slate text-tint-slate-ink")}>
      <Icon aria-label={label} size={20} weight="fill" />
    </span>
  );
}

const dayOf = (call: CallRecord) => new Date(call.started_at ?? call.dialed_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const timeOf = (call: CallRecord) => new Date(call.started_at ?? call.dialed_at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
function dayLabel(day: string): string {
  if (day === indiaToday()) return "Today";
  if (day === indiaDaysAgo(1)) return "Yesterday";
  return formatDate(day);
}

export function CallLogView({ navigate, options, search }: { navigate: (to: string) => void; options: CallOptions; search: string }) {
  const session = useCallSession();
  const params = new URLSearchParams(search);
  const [kind, setKind] = useState<LogKind>(params.get("kind") === "missed" ? "missed" : params.get("kind") === "unsaved" ? "unsaved" : "all");
  const [days, setDays] = useState<(typeof LOG_DAYS)[number]["value"]>("6");
  const [person, setPerson] = useState("");
  const [text, setText] = useState("");
  const q = useDebounced(text.trim());
  const [page, setPage] = useState(0);
  const [logging, setLogging] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  // Delete calls (migration 0596): pick calls, then delete them.
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => { setPage(0); }, [kind, days, person, q]);
  const filters: CallFilters = {
    from: indiaDaysAgo(Number(days)), to: indiaToday(), staff: options.can_review ? person || undefined : undefined, q: q || undefined,
    direction: kind === "outbound" || kind === "inbound" || kind === "missed" || kind === "rejected" ? kind : undefined,
    channel: kind === "whatsapp" ? "whatsapp" : undefined, outcome: kind === "unsaved" ? "unsaved" : undefined,
  };
  const read = useServerRead(() => loadCallLog(filters, page * PAGE, PAGE), [JSON.stringify(filters), page, session.round, session.sheet?.callId ?? null]);
  const data = read.data;
  const groups: [string, CallRecord[]][] = [];
  for (const call of data?.rows ?? []) {
    const day = dayOf(call);
    const last = groups[groups.length - 1];
    if (last && last[0] === day) last[1].push(call); else groups.push([day, [call]]);
  }
  const toggle = (id: string) => {
    const next = new Set(picked ?? []);
    if (next.has(id)) next.delete(id); else next.add(id);
    setPicked(next);
  };
  return (
    <div data-testid="calls-log">
      <Toolbar>
        <input aria-label="Search calls" className="field h-11 w-full rounded-full py-0 text-sm sm:h-10 sm:w-60" onChange={(event) => setText(event.target.value)} placeholder="Search name or number" type="search" value={text} />
        <Filter label="Calls shown" onChange={setKind} options={LOG_KINDS} value={kind} />
        <Filter label="Period" onChange={setDays} options={LOG_DAYS} value={days} />
        {options.can_review ? <Filter label="Person" onChange={setPerson} options={[{ value: "", label: "Everyone" }, ...options.staff.map((member) => ({ value: member.id, label: member.name }))]} value={person} /> : null}
        <span className="ml-auto flex w-full justify-end gap-2 sm:w-auto">
          {options.can_delete && data?.rows.length ? (
            <Button className="h-10 px-3 text-sm sm:h-9" onClick={() => setPicked(picked ? null : new Set())} type="button" variant="ghost">{picked ? "Done" : "Select"}</Button>
          ) : null}
          {options.can_make ? (
            <Button className="h-10 px-3 text-sm sm:h-9" data-testid="calls-log-a-call" onClick={() => setLogging(true)} type="button" variant="secondary"><Plus aria-hidden className="h-4 w-4" />Log a call</Button>
          ) : null}
          {options.can_make ? (
            <Button className="h-10 px-3 text-sm sm:h-9" data-testid="calls-add-calls" onClick={() => { setAdded(null); setAdding(true); }} type="button" variant="secondary"><Plus aria-hidden className="h-4 w-4" />Add calls</Button>
          ) : null}
        </span>
      </Toolbar>
      {added ? <p className="mt-3 px-1 text-sm text-task-text" role="status">{added}</p> : null}
      {adding ? <AddCallsDrawer onAdded={(message) => { setAdding(false); setAdded(message); read.reload(); }} onClose={() => setAdding(false)} /> : null}
      {logging ? <LogCallDrawer onClose={() => setLogging(false)} /> : null}
      {read.error && !data ? <div className="mt-3"><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></div>
        : !data ? <div className="mt-3"><SkeletonRows label="Loading calls" rows={8} /></div> : (
        <>
          {!data.rows.length ? <div className="mt-4"><EmptyState title={q || kind !== "all" ? "No calls match" : "No calls yet"} /></div> : groups.map(([day, calls]) => (
            <section key={day}>
              <ListHeading count={calls.length}>{dayLabel(day)}</ListHeading>
              <Rows label={dayLabel(day)}>
                {calls.map((call) => <CallRow call={call} canOpen={!!options.can_open_clients} key={call.id} me={options.me} navigate={navigate} onChanged={read.reload}
                  onPick={picked ? () => toggle(call.id) : undefined} picked={!!picked?.has(call.id)} />)}
              </Rows>
            </section>
          ))}
          <Pager label="Call log pages" loading={read.loading} onPage={setPage} page={page} size={PAGE} total={data.total} />
          {picked ? <DeleteBar ids={picked} onAll={() => setPicked(new Set(data.rows.map((call) => call.id)))} onDone={() => { setPicked(null); read.reload(); }} /> : null}
        </>
      )}
    </div>
  );
}

/** Deleting the picked calls (migration 0596), with one confirmation. */
function DeleteBar({ ids, onAll, onDone }: { ids: ReadonlySet<string>; onAll: () => void; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true); setError(null);
    try { await deleteCalls([...ids]); onDone(); }
    catch (caught) { setError(errorMessage(caught)); setBusy(false); }
  };
  return (
    <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-task-bg p-2.5 shadow-lift ring-1 ring-task-border lg:bottom-4" data-testid="calls-delete-bar" role="region" aria-label="Delete calls">
      <span className="flex-1 px-1 text-sm text-task-text">{confirming ? `Delete ${ids.size} ${ids.size === 1 ? "call" : "calls"} and their Timeline entries? This cannot be undone.` : `${ids.size} selected`}</span>
      {error ? <span className="w-full px-1 text-xs text-danger" role="alert">{error}</span> : null}
      {confirming ? (
        <>
          <Button className="h-9 px-3 text-sm" disabled={busy} onClick={() => setConfirming(false)} type="button" variant="ghost">Cancel</Button>
          <Button className="h-9 px-3 text-sm" disabled={busy} onClick={() => void remove()} type="button" variant="danger">{busy ? "Deleting…" : "Delete"}</Button>
        </>
      ) : (
        <>
          <Button className="h-9 px-3 text-sm" onClick={onAll} type="button" variant="ghost">Select all</Button>
          <Button className="h-9 px-3 text-sm" disabled={!ids.size} onClick={() => setConfirming(true)} type="button" variant="secondary">Delete</Button>
        </>
      )}
    </div>
  );
}

function CallRow({ call, me, canOpen, navigate, onChanged, onPick, picked }: {
  call: CallRecord; me: string; canOpen: boolean; navigate: (to: string) => void; onChanged: () => void; onPick?: (() => void) | undefined; picked: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const mine = call.staff_id === me;
  const client = call.client;
  const play = async () => {
    if (!call.recording_path) return;
    setError(null);
    try { setUrl(await callRecordingPlayUrl(call.recording_path)); } catch (caught) { setError(errorMessage(caught)); }
  };
  // A call with a number that is not a client (migration 0592) has no sheet and no 360 until it is saved as a client.
  const open = () => onPick ? onPick() : !client ? undefined : mine ? openCallSheet({ callId: call.id, store: crmStoreOfClient(client.code), clientCode: client.code, clientName: client.name, fromQueue: false })
    : canOpen ? navigate(crmCustomerPath(client.code)) : undefined;
  const status = call.rejected ? "Rejected" : client && call.status !== "saved" ? "To fill in" : null;
  return (
    <li className={cn("py-2.5", picked && "bg-gold/5")} data-testid="call-row">
      <div className="flex items-center gap-3">
        {onPick ? <input aria-label={`Select ${callPartyName(call)}`} checked={picked} className="size-5 shrink-0 accent-gold" onChange={onPick} type="checkbox" /> : null}
        <CallIcon call={call} />
        <button className="min-w-0 flex-1 text-left disabled:cursor-default" disabled={!onPick && (!client || (!mine && !canOpen))} onClick={open} type="button">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-bold text-task-text">{callPartyName(call)}</span><KeptOutTag code={client?.code} />
            {call.channel === "whatsapp" ? <span className="shrink-0 text-xs font-semibold text-success">WhatsApp</span> : null}
          </span>
          <span className="block truncate text-[13px] text-task-text-muted">
            {meta(timeOf(call), call.duration_seconds ? callDurationLabel(call.duration_seconds) : null, call.outcome_label ?? call.device_outcome, call.offer?.name, mine ? null : call.staff)}
          </span>
          {call.notes ? <span className="mt-0.5 block line-clamp-1 text-xs text-task-text">{call.notes}</span> : null}
        </button>
        {status ? <span className={cn("shrink-0 rounded-full px-2.5 text-xs font-semibold leading-6", status === "Rejected" ? "bg-tint-rose text-tint-rose-ink" : "bg-tint-amber text-tint-amber-ink")}>{status}</span> : null}
        {call.recording_status === "uploaded" && !url && !onPick ? (
          <button aria-label="Play recording" className="grid size-11 shrink-0 place-items-center rounded-full bg-task-muted text-task-text hover:bg-tint-slate" onClick={() => void play()} type="button"><Play aria-hidden size={19} weight="fill" /></button>
        ) : null}
        {!client && mine && !call.contact?.staff && !saving && !onPick ? (
          <button aria-label={`Save ${callPartyName(call)} as a client`} className="grid size-11 shrink-0 place-items-center rounded-full bg-task-muted text-task-text hover:bg-tint-slate" onClick={() => setSaving(true)} title="Save as client" type="button"><UserPlus aria-hidden size={20} /></button>
        ) : null}
      </div>
      {saving ? <SaveAsClient call={call} onClose={() => setSaving(false)} onSaved={onChanged} /> : null}
      {url ? <audio aria-label="Call recording" autoPlay className="ml-14 mt-2 w-[calc(100%-3.5rem)]" controls src={url} /> : null}
      {error ? <p className="ml-14 text-xs text-danger" role="alert">{error}</p> : null}
    </li>
  );
}

/** "Save as client" (migration 0592): the number of the person's own call becomes a CRM V1 client. */
function SaveAsClient({ call, onClose, onSaved }: { call: CallRecord; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError("Type the client's name."); return; }
    setBusy(true); setError(null);
    try { await makeCallClient(call.id, name.trim()); onClose(); onSaved(); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <form className="ml-14 mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => void save(event)}>
      <label className="min-w-0 flex-1"><span className="label">Client name</span>
        <input autoFocus className="field h-10 py-0" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
      </label>
      <Button className="h-10 px-3 text-sm" disabled={busy} type="submit">{busy ? "Saving…" : "Save as client"}</Button>
      <Button className="h-10 px-3 text-sm" onClick={onClose} type="button" variant="ghost">Cancel</Button>
      {error ? <p className="w-full text-xs text-danger" role="alert">{error}</p> : null}
    </form>
  );
}

/**
 * "Log a call" (migration 0592): a call made or taken where JewelOS cannot see calls (an iPhone, a computer, another
 * phone). A client's number opens the call's sheet; another number is saved as a client first when a name is typed.
 */
function LogCallDrawer({ onClose }: { onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [name, setName] = useState("");
  const [direction, setDirection] = useState<"outbound" | "inbound">("outbound");
  const [channel, setChannel] = useState<"phone" | "whatsapp">("phone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const number = dialableNumber(typed);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!number) { setError("Type the number."); return; }
    setBusy(true); setError(null);
    try {
      const result = await dialNumber(number, direction === "outbound" ? "log_out" : "log", { name: name.trim() || null, channel });
      const logged = result.call?.client;
      if (!result.call || !logged) { setError("This number is not a client. Type the client's name to save them."); return; }
      onClose();
      openCallSheet({ callId: result.call.id, store: "v1", clientCode: logged.code, clientName: logged.name, fromQueue: false });
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <Drawer onClose={onClose} title="Log a call">
      <form className="space-y-3" data-testid="log-a-call" onSubmit={(event) => void save(event)}>
        <label className="block"><span className="label">Number</span>
          <input autoFocus className="field" inputMode="tel" maxLength={20} onChange={(event) => setTyped(event.target.value.replace(/[^\d+ ]/g, ""))} value={typed} />
        </label>
        <label className="block"><span className="label">Client name</span>
          <input className="field" maxLength={120} onChange={(event) => setName(event.target.value)} placeholder="Only for a new number" value={name} />
        </label>
        <Segmented fill label="Who called" onChange={setDirection} options={[{ value: "outbound", label: "I called" }, { value: "inbound", label: "They called" }]} value={direction} />
        <Segmented fill label="Call on" onChange={setChannel} options={[{ value: "phone", label: "Phone" }, { value: "whatsapp", label: "WhatsApp" }]} value={channel} />
        {error ? <ErrorPanel message={error} /> : null}
        <Button className="min-h-11 w-full" disabled={busy || !number} type="submit">{busy ? "Saving…" : "Log and fill in"}</Button>
      </form>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Follow-ups: the person's own, due first.
// ---------------------------------------------------------------------------------------------------------------------
export function CallFollowUpsView() {
  const session = useCallSession();
  const [when, setWhen] = useState<CallFollowUpWhen>("due");
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<MessageTarget | null>(null);
  useEffect(() => { setPage(0); }, [when]);
  const read = useServerRead(() => loadCallFollowUps(when, page * PAGE, PAGE), [when, page, session.round, session.sheet?.callId ?? null]);
  const data = read.data as CallFollowUps | null;
  const total = data ? when === "due" ? data.counts.overdue + data.counts.today : when === "upcoming" ? data.counts.upcoming
    : data.counts.overdue + data.counts.today + data.counts.upcoming : 0;
  const call = async (row: CallFollowUps["rows"][number], channel: "phone" | "whatsapp") => {
    setBusy(row.id); setError(null);
    try { await placeCall({ clientCode: row.client.code, clientName: row.client.name, channel }); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(null); }
  };
  return (
    <div data-testid="calls-follow-ups">
      <Segmented label="Follow-ups shown" onChange={setWhen} options={[
        { value: "due", label: "Due", count: data ? data.counts.overdue + data.counts.today : undefined },
        { value: "upcoming", label: "Upcoming", count: data?.counts.upcoming }, { value: "all", label: "All" },
      ]} value={when} />
      {error ? <div className="mt-3"><ErrorPanel message={error} /></div> : null}
      {read.error && !data ? <div className="mt-3"><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></div>
        : !data ? <div className="mt-3"><SkeletonRows label="Loading follow-ups" rows={6} /></div> : !data.rows.length
        ? <div className="mt-4"><EmptyState title={when === "upcoming" ? "Nothing coming up" : "Nothing due"} /></div> : (
        <div className="mt-3">
          <Rows label="Follow-ups">
            {data.rows.map((row) => {
              const name = row.client.name ?? row.client.code;
              return (
                <li className="flex flex-wrap items-center gap-x-3 py-2.5" key={row.id}>
                  <Avatar name={name} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[15px] font-bold leading-5 text-task-text">{name}<KeptOutTag className="ml-1.5 align-middle" code={row.client.code} /></span>
                    <span className="block break-words text-[13px]">
                      <span className={row.overdue ? "font-semibold text-danger" : "text-task-text-muted"}>{row.overdue ? "Overdue, " : ""}{formatDateTime(row.due_at)}</span>
                      <span className="text-task-text-muted"> · {followUpLabel(row.kind)}{row.reason ? ` · ${row.reason}` : ""}</span>
                    </span>
                  </span>
                  {row.client.do_not_call ? <span className="shrink-0 rounded-full bg-tint-rose px-2.5 text-xs font-semibold leading-6 text-tint-rose-ink">Do not call</span>
                    : <ContactActions busy={busy === row.id} name={name} onCall={() => void call(row, "phone")} onMessage={() => setMessage({ code: row.client.code, name: row.client.name, offer: null })} onWhatsApp={() => void call(row, "whatsapp")} />}
                  {row.client.do_not_call ? null : <button className="ml-14 min-h-11 text-sm font-semibold text-task-text-muted hover:text-task-text sm:hidden" onClick={() => setMessage({ code: row.client.code, name: row.client.name, offer: null })} type="button">WhatsApp message</button>}
                </li>
              );
            })}
          </Rows>
        </div>
      )}
      {data ? <Pager label="Follow-up pages" loading={read.loading} onPage={setPage} page={page} size={PAGE} total={total} /> : null}
      {message ? <MessageDrawer onClose={() => setMessage(null)} target={message} /> : null}
    </div>
  );
}
