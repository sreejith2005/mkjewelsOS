import { useEffect, useState, type FormEvent } from "react";
import { ChevronDown, ExternalLink, MessageCircle, MessageSquareText, Mic, NotebookPen, Phone, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, SkipForward, UserPlus } from "lucide-react";
import {
  callDurationLabel, callPartyName, crmCustomerPath, crmStoreOfClient, dialableNumber,
  type CallAllocation, type CallDialResult, type CallAllocations, type CallFilters, type CallFollowUps, type CallFollowUpWhen, type CallListItem, type CallOptions, type CallRecord,
} from "@jewelos/core";
import { callRecordingPlayUrl, dialNumber, loadCallAllocations, loadCallFollowUps, loadCallLog, makeCallClient, skipCallListItem } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Drawer, EmptyState, ErrorPanel, Pager, Panel, Pill, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { channelLabel, followUpLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { indiaToday, useServerRead } from "@/features/crm/CrmShared";
import { openCallSheet, placeCall, useCallSession } from "./callSession";
import { WhatsAppMessage } from "./WhatsAppButtons";

const PAGE = 50;

/** A day in India, `days` before today. */
function daysAgo(days: number): string {
  const today = new Date(`${indiaToday()}T12:00:00+05:30`);
  return new Date(today.getTime() - days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** Typed text waits this long before it is searched. */
function useDebounced(value: string, ms = 350): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => { const timer = window.setTimeout(() => setDebounced(value), ms); return () => window.clearTimeout(timer); }, [value, ms]);
  return debounced;
}

function initial(name: string | null, code: string): string {
  return (name?.trim()[0] ?? code[0] ?? "?").toUpperCase();
}

/**
 * The round buttons on the right of a client, as in Runo: Call (the phone's own dialler), WhatsApp call and WhatsApp
 * message (owner 2026-12-21: three separate choices).
 */
function CallButtons({ name, onCall, onWhatsApp, onMessage, busy }: { name: string; onCall: () => void; onWhatsApp: () => void; onMessage: () => void; busy: boolean }) {
  return (
    <div className="flex shrink-0 flex-col gap-1.5">
      <button aria-label={`Call ${name}`} className="flex size-11 items-center justify-center rounded-full border border-gold/50 text-gold-secondary hover:bg-gold/10 disabled:opacity-50" disabled={busy} onClick={onCall} type="button">
        <Phone aria-hidden className="size-5" />
      </button>
      <button aria-label={`WhatsApp call ${name}`} className="flex size-11 items-center justify-center rounded-full border border-task-border text-task-text-muted hover:bg-task-muted disabled:opacity-50" disabled={busy} onClick={onWhatsApp} type="button">
        <MessageCircle aria-hidden className="size-5" />
      </button>
      <button aria-label={`WhatsApp message ${name}`} className="flex size-11 items-center justify-center rounded-full border border-task-border text-task-text-muted hover:bg-task-muted disabled:opacity-50" disabled={busy} onClick={onMessage} type="button">
        <MessageSquareText aria-hidden className="size-5" />
      </button>
    </div>
  );
}

type MessageTarget = Readonly<{ code: string; name: string | null; offer: string | null }>;

/** "WhatsApp message": the message is written here, kept on the client's Timeline and opened in WhatsApp to send. */
function MessageDrawer({ target, onClose }: { target: MessageTarget; onClose: () => void }) {
  return (
    <Drawer description={target.name ?? target.code} onClose={onClose} title="WhatsApp message">
      <WhatsAppMessage clientCode={target.code} clientName={target.name} offer={target.offer} startOpen />
    </Drawer>
  );
}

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
    <div className="space-y-3" data-testid="calls-allocations">
      <div className="grid gap-2 sm:grid-cols-[1fr_12rem_12rem]">
        <input aria-label="Search" className="field" onChange={(event) => setText(event.target.value)} placeholder="Search name, Client ID or number" type="search" value={text} />
        {data && data.lists.length > 1 ? (
          <select aria-label="List" className="field" onChange={(event) => setList(event.target.value)} value={list}>
            <option value="">All lists</option>
            {data.lists.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.pending})</option>)}
          </select>
        ) : null}
        {options.offers?.length ? (
          <select aria-label="Offer" className="field" onChange={(event) => setOffer(event.target.value)} value={offer}>
            <option value="">All offers</option>
            {options.offers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        ) : null}
      </div>
      {error ? <ErrorPanel message={error} /> : null}
      {read.error && !data ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />
        : !data ? <SkeletonRows label="Loading your clients" rows={6} /> : (
        <>
          {data.unsaved.length ? (
            <Panel count={data.unsaved.length} title="To fill in">
              <ul className="divide-y divide-task-border">
                {data.unsaved.flatMap((item) => item.client ? [{ item, client: item.client }] : []).map(({ item, client }) => (
                  <li className="flex items-center gap-2 py-2" key={item.id}>
                    <CallIcon call={item} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-task-text">{client.name ?? client.code}</span>
                      <span className="block truncate text-xs text-task-text-muted">{[formatDateTime(item.started_at ?? item.dialed_at), item.device_outcome, item.offer?.name].filter(Boolean).join(" · ")}</span>
                    </span>
                    <Button className="min-h-11 px-3 text-xs sm:min-h-9" onClick={() => openCallSheet({ callId: item.id, store: crmStoreOfClient(client.code), clientCode: client.code, clientName: client.name, fromQueue: false })} type="button" variant="secondary">Fill in</Button>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
          <Panel count={data.total} title="Allocations">
            {!data.rows.length ? <EmptyState title={q || list || offer ? "No clients match" : "No calls waiting"}>{q || list || offer ? "Change the search or the filters." : "Clients given to you to call show here."}</EmptyState> : (
              <ul className="space-y-2">
                {data.rows.map((item) => <AllocationCard busy={busy === item.id} canOpen={!!options.can_open_clients} item={item} key={item.id} navigate={navigate}
                  onCall={(channel) => void call(item, channel)} onMessage={() => setMessage({ code: item.client.code, name: item.client.name, offer: item.offer?.name ?? null })} onSkip={() => void skip(item)} />)}
              </ul>
            )}
            <Pager label="Allocation pages" loading={read.loading} onPage={setPage} page={page} size={PAGE} total={data.total} />
          </Panel>
        </>
      )}
      {message ? <MessageDrawer onClose={() => setMessage(null)} target={message} /> : null}
    </div>
  );
}

function AllocationCard({ item, busy, canOpen, navigate, onCall, onMessage, onSkip }: {
  item: CallAllocation; busy: boolean; canOpen: boolean; navigate: (to: string) => void; onCall: (channel: "phone" | "whatsapp") => void; onMessage: () => void; onSkip: () => void;
}) {
  const [open, setOpen] = useState(false);
  const name = item.client.name ?? item.client.code;
  return (
    <li className="rounded-xl border border-task-border bg-task-bg p-3" data-testid="allocation">
      <div className="flex gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gold/15 text-base font-semibold text-gold-secondary">{initial(item.client.name, item.client.code)}</span>
        <button aria-expanded={open} className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)} type="button">
          <span className="flex items-center gap-1 font-semibold text-task-text"><span className="truncate">{name}</span><ChevronDown aria-hidden className={cn("size-4 shrink-0 text-task-text-muted transition", open && "rotate-180")} /></span>
          <span className="mt-1 flex flex-wrap gap-1">
            <Pill tone={item.attempts ? "warning" : "neutral"}>{item.attempts ? item.last_outcome_label ?? "Tried" : "Not contacted"}</Pill>
            {item.offer ? <Pill tone="gold">{item.offer.name}</Pill> : null}
          </span>
          <span className="mt-1 grid grid-cols-2 gap-x-3 text-xs text-task-text-muted">
            <span className="truncate">{item.list_name}</span>
            <span className="truncate text-right">Given by {item.added_by_name ?? "—"}</span>
            <span className="truncate">{item.client.code}{item.client.city ? ` · ${item.client.city}` : ""}</span>
            <span className="truncate text-right">{formatDate(item.added_at)}</span>
          </span>
        </button>
        <CallButtons busy={busy} name={name} onCall={() => onCall("phone")} onMessage={onMessage} onWhatsApp={() => onCall("whatsapp")} />
      </div>
      {open ? (
        <div className="mt-2 border-t border-task-border pt-2">
          {item.open_follow_up ? <p className="text-sm text-task-text">{followUpLabel(item.open_follow_up.kind)} due {formatDate(item.open_follow_up.due_at)}{item.open_follow_up.reason ? `: ${item.open_follow_up.reason}` : ""}</p> : null}
          <ClientBrief item={item} />
          <div className="mt-2 flex flex-wrap gap-2">
            <Button className="min-h-11 sm:min-h-9" disabled={busy} onClick={onSkip} type="button" variant="ghost"><SkipForward aria-hidden className="h-4 w-4" />Skip</Button>
            {canOpen ? <Button className="min-h-11 sm:min-h-9" onClick={() => navigate(crmCustomerPath(item.client.code))} type="button" variant="ghost"><ExternalLink aria-hidden className="h-4 w-4" />Open 360</Button> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** What the client database knows about the client, so the caller knows who they are calling. */
function ClientBrief({ item }: { item: CallListItem }) {
  const client = item.client;
  const facts: [string, string][] = [];
  if (client.first_seen_at) facts.push(["Client since", formatDate(client.first_seen_at)]);
  if (client.first_source) facts.push(["Came from", client.first_source]);
  if (client.interaction_count) facts.push(["Contacts", String(client.interaction_count)]);
  if (client.last_purchase_at) facts.push(["Last purchase", formatDate(client.last_purchase_at)]);
  else if (client.interaction_count) facts.push(["Purchases", "None recorded"]);
  if (client.birthday) facts.push(["Birthday", client.birthday]);
  if (client.anniversary) facts.push(["Anniversary", client.anniversary]);
  if (client.occupation) facts.push(["Occupation", client.occupation]);
  if (client.communication_preference) facts.push(["Prefers", client.communication_preference]);
  if (client.segment) facts.push(["Segment", client.segment]);
  if (!facts.length && !item.recent?.length) return null;
  return (
    <div className="mt-2 space-y-2" data-testid="calls-next-brief">
      {facts.length ? (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-3">
          {facts.map(([label, value]) => (
            <div className="min-w-0" key={label}><dt className="text-xs text-task-text-muted">{label}</dt><dd className="truncate text-task-text">{value}</dd></div>
          ))}
        </dl>
      ) : null}
      {item.recent?.length ? (
        <div>
          <p className="text-xs font-semibold text-task-text-muted">Recent contacts</p>
          <ul className="mt-1 space-y-1">
            {item.recent.map((contact, index) => (
              <li className="text-sm text-task-text" key={`${contact.occurred_at}-${index}`}>
                <span className="text-task-text-muted">{formatDate(contact.occurred_at)} · {channelLabel(contact.channel)}{contact.staff ? ` · ${contact.staff}` : ""}</span>
                {contact.outcome || contact.notes ? <span className="block line-clamp-2">{[contact.outcome, contact.notes].filter(Boolean).join(": ")}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Call log: every call, as the phone's own call history shows it.
// ---------------------------------------------------------------------------------------------------------------------
type LogKind = "all" | "outbound" | "inbound" | "missed" | "rejected" | "whatsapp" | "unsaved";
const LOG_KINDS: readonly Readonly<{ value: LogKind; label: string }>[] = [
  { value: "all", label: "All" }, { value: "outbound", label: "Outgoing" }, { value: "inbound", label: "Incoming" },
  { value: "missed", label: "Missed" }, { value: "rejected", label: "Rejected" }, { value: "whatsapp", label: "WhatsApp" }, { value: "unsaved", label: "Not filled in" },
];
const LOG_DAYS = [{ value: "0", label: "Today" }, { value: "6", label: "Last 7 days" }, { value: "29", label: "Last 30 days" }, { value: "89", label: "Last 90 days" }] as const;

function CallIcon({ call }: { call: CallRecord }) {
  const missed = call.direction === "inbound" && call.answered !== true && call.status !== "dialing";
  const Icon = call.rejected ? PhoneOff : missed ? PhoneMissed : call.direction === "inbound" ? PhoneIncoming : PhoneOutgoing;
  const label = call.rejected ? "Rejected" : missed ? "Missed" : call.direction === "inbound" ? "Incoming" : "Outgoing";
  return <Icon aria-label={label} className={cn("size-4 shrink-0", missed ? "text-danger" : "text-task-text-muted")} />;
}

export function CallLogView({ navigate, options, search }: { navigate: (to: string) => void; options: CallOptions; search: string }) {
  const session = useCallSession();
  const [kind, setKind] = useState<LogKind>(new URLSearchParams(search).get("kind") === "missed" ? "missed" : "all");
  const [days, setDays] = useState<(typeof LOG_DAYS)[number]["value"]>("6");
  const [person, setPerson] = useState("");
  const [page, setPage] = useState(0);
  const [logging, setLogging] = useState(false);
  useEffect(() => { setPage(0); }, [kind, days, person]);
  const filters: CallFilters = {
    from: daysAgo(Number(days)), to: indiaToday(), staff: options.can_review ? person || undefined : undefined,
    direction: kind === "outbound" || kind === "inbound" || kind === "missed" || kind === "rejected" ? kind : undefined,
    channel: kind === "whatsapp" ? "whatsapp" : undefined, outcome: kind === "unsaved" ? "unsaved" : undefined,
  };
  const read = useServerRead(() => loadCallLog(filters, page * PAGE, PAGE), [JSON.stringify(filters), page, session.round, session.sheet?.callId ?? null]);
  const data = read.data;
  return (
    <div className="space-y-3" data-testid="calls-log">
      <Segmented className="w-full flex-wrap sm:w-auto" label="Calls shown" onChange={setKind} options={LOG_KINDS} value={kind} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Period" className="field min-h-9 w-auto py-1" onChange={(event) => setDays(event.target.value as typeof days)} value={days}>
          {LOG_DAYS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        {options.can_review ? (
          <select aria-label="Person" className="field min-h-9 w-auto min-w-0 flex-1 py-1 sm:max-w-xs" onChange={(event) => setPerson(event.target.value)} value={person}>
            <option value="">Everyone</option>
            {options.staff.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select>
        ) : null}
        {options.can_make ? (
          <Button className="ml-auto min-h-11 sm:min-h-9" data-testid="calls-log-a-call" onClick={() => setLogging(true)} type="button" variant="secondary">
            <NotebookPen aria-hidden className="h-4 w-4" />Log a call
          </Button>
        ) : null}
      </div>
      {logging ? <LogCallDrawer onClose={() => setLogging(false)} /> : null}
      {read.error && !data ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />
        : !data ? <SkeletonRows label="Loading calls" rows={8} /> : (
        <Panel count={data.total} title="Call log">
          {!data.rows.length ? <EmptyState title="No calls">Calls you make and receive show here.</EmptyState> : (
            <ul className="divide-y divide-task-border">{data.rows.map((call) => <CallRow call={call} canOpen={!!options.can_open_clients} key={call.id} me={options.me} navigate={navigate} onChanged={read.reload} />)}</ul>
          )}
          <Pager label="Call log pages" loading={read.loading} onPage={setPage} page={page} size={PAGE} total={data.total} />
        </Panel>
      )}
    </div>
  );
}

function CallRow({ call, me, canOpen, navigate, onChanged }: { call: CallRecord; me: string; canOpen: boolean; navigate: (to: string) => void; onChanged: () => void }) {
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
  const open = () => !client ? undefined : mine ? openCallSheet({ callId: call.id, store: crmStoreOfClient(client.code), clientCode: client.code, clientName: client.name, fromQueue: false })
    : canOpen ? navigate(crmCustomerPath(client.code)) : undefined;
  return (
    <li className="py-2" data-testid="call-row">
      <div className="flex items-start gap-3">
        <span className="mt-1"><CallIcon call={call} /></span>
        <button className="min-w-0 flex-1 text-left disabled:cursor-default" disabled={!client || (!mine && !canOpen)} onClick={open} type="button">
          <span className="flex items-center gap-1.5">
            <span className="truncate font-semibold text-task-text">{callPartyName(call)}</span>
            {call.channel === "whatsapp" ? <Pill tone="neutral">WhatsApp</Pill> : null}
            {call.rejected ? <Pill tone="danger">Rejected</Pill> : null}
            {client && call.status !== "saved" ? <Pill tone="warning">To fill in</Pill> : null}
          </span>
          <span className="block truncate text-xs text-task-text-muted">
            {[formatDateTime(call.started_at ?? call.dialed_at), call.duration_seconds ? callDurationLabel(call.duration_seconds) : null,
              call.outcome_label ?? call.device_outcome, call.offer?.name, mine ? null : call.staff].filter(Boolean).join(" · ")}
          </span>
          {call.notes ? <span className="mt-0.5 block line-clamp-2 text-sm text-task-text">{call.notes}</span> : null}
        </button>
        {call.recording_status === "uploaded" && !url ? <Button aria-label="Play recording" className="size-11 shrink-0 p-0 sm:size-9" onClick={() => void play()} type="button" variant="ghost"><Mic aria-hidden className="h-4 w-4" /></Button> : null}
        {!client && mine && !call.contact?.staff && !saving ? (
          <Button aria-label={`Save ${callPartyName(call)} as a client`} className="size-11 shrink-0 p-0 sm:size-9" onClick={() => setSaving(true)} type="button" variant="ghost"><UserPlus aria-hidden className="h-4 w-4" /></Button>
        ) : null}
      </div>
      {saving ? <SaveAsClient call={call} onClose={() => setSaving(false)} onSaved={onChanged} /> : null}
      {url ? <audio aria-label="Call recording" className="mt-1 w-full" controls preload="none" src={url} /> : null}
      {error ? <p className="text-xs text-danger" role="alert">{error}</p> : null}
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
    <form className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-task-border p-2" onSubmit={(event) => void save(event)}>
      <label className="min-w-0 flex-1"><span className="label">Client name</span>
        <input autoFocus className="field" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
      </label>
      <Button className="min-h-11 sm:min-h-9" disabled={busy} type="submit">{busy ? "Saving…" : "Save as client"}</Button>
      <Button className="min-h-11 sm:min-h-9" onClick={onClose} type="button" variant="ghost">Cancel</Button>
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
  const [found, setFound] = useState<CallDialResult | null>(null);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const number = dialableNumber(typed);
  useEffect(() => {
    setFound(null); setError(null);
    if (!number) return;
    let live = true;
    setLooking(true);
    const timer = window.setTimeout(() => {
      dialNumber(number, "lookup").then((result) => { if (live) setFound(result); }).catch((caught: unknown) => { if (live) setError(errorMessage(caught)); })
        .finally(() => { if (live) setLooking(false); });
    }, 350);
    return () => { live = false; window.clearTimeout(timer); };
  }, [number]);
  const client = found?.found ? found.client ?? null : null;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!number) { setError("Type the number."); return; }
    if (!client && !name.trim()) { setError("This number is not a client. Type the client's name to save them."); return; }
    setBusy(true); setError(null);
    try {
      const result = await dialNumber(number, direction === "outbound" ? "log_out" : "log", { name: client ? null : name.trim(), channel });
      const logged = result.call?.client;
      if (!result.call || !logged) { setError("This number could not be saved as a client."); return; }
      onClose();
      openCallSheet({ callId: result.call.id, store: "v1", clientCode: logged.code, clientName: logged.name, fromQueue: false });
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <Drawer description="A call JewelOS did not see" onClose={onClose} title="Log a call">
      <form className="space-y-3" data-testid="log-a-call" onSubmit={(event) => void save(event)}>
        <label className="block"><span className="label">Number</span>
          <input autoFocus className="field" inputMode="tel" maxLength={20} onChange={(event) => setTyped(event.target.value.replace(/[^\d+ ]/g, ""))} value={typed} />
        </label>
        {client ? <p className="text-sm text-task-text"><span className="font-semibold">{client.name ?? client.code}</span> · {client.code}{client.do_not_call ? <span className="text-danger"> · Do not call</span> : null}</p>
          : number && found && !found.found ? (
            <label className="block"><span className="label">Client name</span>
              <input className="field" maxLength={120} onChange={(event) => setName(event.target.value)} placeholder="Not a client yet" value={name} />
            </label>
          ) : looking ? <p className="text-xs text-task-text-muted">Looking up…</p> : null}
        <Segmented label="Who called" onChange={setDirection} options={[{ value: "outbound", label: "I called" }, { value: "inbound", label: "They called" }]} value={direction} />
        <Segmented label="Call on" onChange={setChannel} options={[{ value: "phone", label: "Phone" }, { value: "whatsapp", label: "WhatsApp" }]} value={channel} />
        {error ? <ErrorPanel message={error} /> : null}
        <Button className="min-h-11 w-full" disabled={busy || looking || !number} type="submit">{busy ? "Saving…" : "Log and fill in"}</Button>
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
    <div className="space-y-3" data-testid="calls-follow-ups">
      <Segmented label="Follow-ups shown" onChange={setWhen} options={[
        { value: "due", label: "Due", count: data ? data.counts.overdue + data.counts.today : undefined },
        { value: "upcoming", label: "Upcoming", count: data?.counts.upcoming }, { value: "all", label: "All" },
      ]} value={when} />
      {error ? <ErrorPanel message={error} /> : null}
      {read.error && !data ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} />
        : !data ? <SkeletonRows label="Loading follow-ups" rows={6} /> : !data.rows.length
        ? <EmptyState title={when === "upcoming" ? "Nothing coming" : "Nothing due"}>Follow-ups you set after a call show here on their day.</EmptyState> : (
        <ul className="space-y-2">
          {data.rows.map((row) => {
            const name = row.client.name ?? row.client.code;
            return (
              <li className="flex gap-3 rounded-xl border border-task-border bg-task-bg p-3" key={row.id}>
                <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gold/15 text-base font-semibold text-gold-secondary">{initial(row.client.name, row.client.code)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-task-text">{name}</span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    <Pill tone={row.overdue ? "danger" : "gold"}>{row.overdue ? "Overdue" : formatDateTime(row.due_at)}</Pill>
                    <Pill tone="neutral">{followUpLabel(row.kind)}</Pill>
                  </span>
                  {row.reason ? <span className="mt-1 block line-clamp-2 text-sm text-task-text">{row.reason}</span> : null}
                  <span className="block truncate text-xs text-task-text-muted">{row.client.code}{row.client.city ? ` · ${row.client.city}` : ""}{row.overdue ? ` · due ${formatDateTime(row.due_at)}` : ""}</span>
                </span>
                {row.client.do_not_call ? <Pill tone="danger">Do not call</Pill>
                  : <CallButtons busy={busy === row.id} name={name} onCall={() => void call(row, "phone")} onMessage={() => setMessage({ code: row.client.code, name: row.client.name, offer: null })} onWhatsApp={() => void call(row, "whatsapp")} />}
              </li>
            );
          })}
        </ul>
      )}
      {data ? <Pager label="Follow-up pages" loading={read.loading} onPage={setPage} page={page} size={PAGE} total={total} /> : null}
      {message ? <MessageDrawer onClose={() => setMessage(null)} target={message} /> : null}
    </div>
  );
}
