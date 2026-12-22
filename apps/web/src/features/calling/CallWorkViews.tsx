import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown, MessageCircle, MessageSquareText, Phone, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, Play, Plus, UserPlus } from "@/components/icons";
import {
  callDurationLabel, callPartyName, crmCustomerPath, crmStoreOfClient, dialableNumber,
  type CallAllocation, type CallAllocations, type CallFilters, type CallFollowUps, type CallFollowUpWhen, type CallListItem, type CallOptions, type CallRecord,
} from "@jewelos/core";
import {
  callRecordingPlayUrl, deleteCalls, dialNumber, loadCallAllocations, loadCallFollowUps, loadCallLog, makeCallClient, skipCallListItem,
} from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Drawer, EmptyState, ErrorPanel, Pager, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { channelLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { indiaDaysAgo, indiaToday, useDebounced, useServerRead } from "@/features/crm/CrmShared";
import { openCallSheet, placeCall, useCallSession } from "./callSession";
import { WhatsAppMessage } from "./WhatsAppButtons";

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
    <select aria-label={label} className={cn("field h-10 min-w-[6.5rem] flex-1 py-0 text-sm sm:h-9 sm:w-auto sm:flex-none", className)} onChange={(event) => onChange(event.target.value as T)} value={value}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

/** A small heading over a list, with how many. */
export function ListHeading({ children, count, action }: { children: ReactNode; count?: number; action?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-2 pb-1.5 pt-4">
      <h2 className="text-sm font-semibold text-task-text">{children}{count !== undefined ? <span className="ml-1.5 font-normal tabular-nums text-task-text-muted">{count}</span> : null}</h2>
      {action}
    </div>
  );
}

/** Rows separated by hairlines, edge to edge. */
function Rows({ children, label }: { children: ReactNode; label: string }) {
  return <ul aria-label={label} className="divide-y divide-task-border border-y border-task-border">{children}</ul>;
}

function Avatar({ name, code }: { name: string | null; code: string }) {
  return (
    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-task-muted text-sm font-semibold text-task-text">
      {(name?.trim()[0] ?? code[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** Call (the phone's own dialler), WhatsApp call and WhatsApp message: three choices, side by side. */
function ContactActions({ name, busy, onCall, onWhatsApp, onMessage }: { name: string; busy: boolean; onCall: () => void; onWhatsApp: () => void; onMessage: () => void }) {
  const ghost = "flex size-10 items-center justify-center rounded-full text-task-text-muted hover:bg-task-muted hover:text-task-text disabled:opacity-50";
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <button aria-label={`WhatsApp message ${name}`} className={ghost} disabled={busy} onClick={onMessage} title="WhatsApp message" type="button"><MessageSquareText aria-hidden className="size-[18px]" /></button>
      <button aria-label={`WhatsApp call ${name}`} className={ghost} disabled={busy} onClick={onWhatsApp} title="WhatsApp call" type="button"><MessageCircle aria-hidden className="size-[18px]" /></button>
      <button aria-label={`Call ${name}`} className="ml-1 flex size-10 items-center justify-center rounded-full bg-gold text-on-gold hover:brightness-105 disabled:opacity-50" disabled={busy} onClick={onCall} title="Call" type="button">
        <Phone aria-hidden className="size-[18px]" />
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
  const unsaved = (data?.unsaved ?? []).flatMap((item) => item.client ? [{ item, client: item.client }] : []);

  const call = async (item: CallListItem, channel: "phone" | "whatsapp") => {
    setBusy(item.id); setError(null);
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
        <input aria-label="Search" className="field h-10 w-full py-0 text-sm sm:h-9 sm:w-72" onChange={(event) => setText(event.target.value)} placeholder="Search name, Client ID or number" type="search" value={text} />
        {data && data.lists.length > 1 ? (
          <Filter label="List" onChange={setList} options={[{ value: "", label: "All lists" }, ...data.lists.map((item) => ({ value: item.id, label: `${item.name} (${item.pending})` }))]} value={list} />
        ) : null}
        {options.offers?.length ? <Filter label="Offer" onChange={setOffer} options={[{ value: "", label: "All offers" }, ...options.offers.map((item) => ({ value: item.id, label: item.name }))]} value={offer} /> : null}
      </Toolbar>
      {error ? <div className="mt-3"><ErrorPanel message={error} /></div> : null}
      {read.error && !data ? <div className="mt-3"><ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /></div>
        : !data ? <div className="mt-3"><SkeletonRows label="Loading your clients" rows={6} /></div> : (
        <>
          {unsaved.length ? (
            <>
              <ListHeading count={unsaved.length}>To fill in</ListHeading>
              <Rows label="Calls to fill in">
                {unsaved.map(({ item, client }) => (
                  <li className="flex items-center gap-3 py-2.5" key={item.id}>
                    <CallIcon call={item} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-task-text">{client.name ?? client.code}</span>
                      <span className="block truncate text-xs text-task-text-muted">{meta(formatDateTime(item.started_at ?? item.dialed_at), item.device_outcome, item.offer?.name)}</span>
                    </span>
                    <Button className="h-9 px-3 text-xs" onClick={() => openCallSheet({ callId: item.id, store: crmStoreOfClient(client.code), clientCode: client.code, clientName: client.name, fromQueue: false })} type="button" variant="secondary">Fill in</Button>
                  </li>
                ))}
              </Rows>
            </>
          ) : null}
          <ListHeading count={data.total}>To call</ListHeading>
          {!data.rows.length ? <EmptyState title={q || list || offer ? "No clients match" : "No clients to call"} /> : (
            <Rows label="Clients to call">
              {data.rows.map((item) => <AllocationRow busy={busy === item.id} canOpen={!!options.can_open_clients} item={item} key={item.id} navigate={navigate}
                onCall={(channel) => void call(item, channel)} onMessage={() => setMessage({ code: item.client.code, name: item.client.name, offer: item.offer?.name ?? null })} onSkip={() => void skip(item)} />)}
            </Rows>
          )}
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
        <Avatar code={item.client.code} name={item.client.name} />
        <button aria-expanded={open} className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)} type="button">
          <span className="flex items-center gap-1">
            <span className="truncate text-sm font-semibold text-task-text">{name}</span>
            <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </span>
          <span className="block truncate text-xs text-task-text-muted">
            {item.offer ? <span className="font-semibold text-gold-secondary">{item.offer.name} · </span> : null}
            {meta(item.attempts ? item.last_outcome_label ?? "Tried" : "Not called yet", item.list_name, formatDate(item.added_at))}
          </span>
        </button>
        <ContactActions busy={busy} name={name} onCall={() => onCall("phone")} onMessage={onMessage} onWhatsApp={() => onCall("whatsapp")} />
      </div>
      {open ? (
        <div className="ml-12 mt-2 space-y-2">
          {item.open_follow_up ? <p className="text-sm text-task-text">{followUpLabel(item.open_follow_up.kind)} due {formatDate(item.open_follow_up.due_at)}{item.open_follow_up.reason ? `: ${item.open_follow_up.reason}` : ""}</p> : null}
          <ClientBrief item={item} />
          <div className="flex flex-wrap gap-2 text-sm">
            {canOpen ? <button className="font-semibold text-gold-secondary hover:underline" onClick={() => navigate(crmCustomerPath(item.client.code))} type="button">Open client</button> : null}
            <button className="text-task-text-muted hover:text-task-text disabled:opacity-50" disabled={busy} onClick={onSkip} type="button">Skip</button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** What the client database knows, so the caller knows who they are calling. */
function ClientBrief({ item }: { item: CallAllocation }) {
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
      {item.recent?.length ? (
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
    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", missed ? "bg-tint-rose text-tint-rose-ink" : "bg-task-muted text-task-text-muted")}>
      <Icon aria-label={label} className="size-4" />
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
        <input aria-label="Search calls" className="field h-10 w-full py-0 text-sm sm:h-9 sm:w-60" onChange={(event) => setText(event.target.value)} placeholder="Search name or number" type="search" value={text} />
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
        </span>
      </Toolbar>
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
    <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-task-border bg-task-bg p-2 shadow-lg lg:bottom-4" data-testid="calls-delete-bar" role="region" aria-label="Delete calls">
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
            <span className="truncate text-sm font-semibold text-task-text">{callPartyName(call)}</span>
            {call.channel === "whatsapp" ? <span className="shrink-0 text-xs font-semibold text-success">WhatsApp</span> : null}
          </span>
          <span className="block truncate text-xs text-task-text-muted">
            {meta(timeOf(call), call.duration_seconds ? callDurationLabel(call.duration_seconds) : null, call.outcome_label ?? call.device_outcome, call.offer?.name, mine ? null : call.staff)}
          </span>
          {call.notes ? <span className="mt-0.5 block line-clamp-1 text-xs text-task-text">{call.notes}</span> : null}
        </button>
        {status ? <span className={cn("shrink-0 rounded px-1.5 text-xs font-semibold leading-5", status === "Rejected" ? "bg-tint-rose text-tint-rose-ink" : "bg-warning/15 text-warning")}>{status}</span> : null}
        {call.recording_status === "uploaded" && !url && !onPick ? (
          <button aria-label="Play recording" className="flex size-9 shrink-0 items-center justify-center rounded-full text-task-text-muted hover:bg-task-muted hover:text-task-text" onClick={() => void play()} type="button"><Play aria-hidden className="size-4" /></button>
        ) : null}
        {!client && mine && !call.contact?.staff && !saving && !onPick ? (
          <button aria-label={`Save ${callPartyName(call)} as a client`} className="flex size-9 shrink-0 items-center justify-center rounded-full text-task-text-muted hover:bg-task-muted hover:text-task-text" onClick={() => setSaving(true)} title="Save as client" type="button"><UserPlus aria-hidden className="size-4" /></button>
        ) : null}
      </div>
      {saving ? <SaveAsClient call={call} onClose={() => setSaving(false)} onSaved={onChanged} /> : null}
      {url ? <audio aria-label="Call recording" autoPlay className="ml-12 mt-2 w-[calc(100%-3rem)]" controls src={url} /> : null}
      {error ? <p className="ml-12 text-xs text-danger" role="alert">{error}</p> : null}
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
    <form className="ml-12 mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => void save(event)}>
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
                <li className="flex items-center gap-3 py-2.5" key={row.id}>
                  <Avatar code={row.client.code} name={row.client.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-task-text">{name}</span>
                    <span className="block truncate text-xs">
                      <span className={row.overdue ? "font-semibold text-danger" : "text-task-text-muted"}>{row.overdue ? `Overdue, ${formatDateTime(row.due_at)}` : formatDateTime(row.due_at)}</span>
                      <span className="text-task-text-muted"> · {followUpLabel(row.kind)}{row.reason ? ` · ${row.reason}` : ""}</span>
                    </span>
                  </span>
                  {row.client.do_not_call ? <span className="shrink-0 rounded bg-danger/10 px-1.5 text-xs font-semibold leading-5 text-danger">Do not call</span>
                    : <ContactActions busy={busy === row.id} name={name} onCall={() => void call(row, "phone")} onMessage={() => setMessage({ code: row.client.code, name: row.client.name, offer: null })} onWhatsApp={() => void call(row, "whatsapp")} />}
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
