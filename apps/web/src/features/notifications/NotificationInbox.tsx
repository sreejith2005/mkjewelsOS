import { formatKolkataDateTime } from "@jewelos/core";
import { useMemo, useState } from "react";
import { Bell, CalendarDays, CheckCheck, Circle, CircleCheck, ClipboardList, ListChecks, PhoneCall, Search, UsersThree, Workflow, type IconType } from "@/components/icons";
import { Chip, IconTile, type Tone } from "@/components/kit";
import { cn } from "@/lib/utils";
import { Button, Notice } from "@/components/ui";
import { markAllNotifications, markNotification } from "./api";
import type { InboxNotification } from "./types";
import { filterInbox, notificationDestination } from "./viewModel";

/** What a message is about, as an icon; its words are always beside it. */
function eventLook(event: string): Readonly<{ icon: IconType; tone: Tone }> {
  if (/overdue|escalat|fail|reject|breach/.test(event)) return { icon: Bell, tone: "rose" };
  if (event.includes("fms")) return { icon: Workflow, tone: "amber" };
  if (/form|submission/.test(event)) return { icon: ClipboardList, tone: "gold" };
  if (event.includes("call")) return { icon: PhoneCall, tone: "green" };
  if (/crm|customer|client|walkin/.test(event)) return { icon: UsersThree, tone: "rose" };
  if (/leave|availab|attendance|reminder/.test(event)) return { icon: CalendarDays, tone: "green" };
  return event.includes("task") ? { icon: ListChecks, tone: "gold" } : { icon: Bell, tone: "slate" };
}

export function NotificationInbox({ items, loading, error, onRefresh, onNavigate }: { items: readonly InboxNotification[]; loading: boolean; error: string | null; onRefresh: () => Promise<void>; onNavigate: (path: string) => void }) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [eventType, setEventType] = useState("");
  const [priority, setPriority] = useState("");
  const [search, setSearch] = useState("");
  const [visible, setVisible] = useState(25);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const eventTypes = useMemo(() => [...new Set(items.flatMap((item) => typeof item.event_type === "string" ? [item.event_type] : []))].sort(), [items]);
  const filtered = useMemo(() => filterInbox(items, { unreadOnly, eventType, priority, search }), [eventType, items, priority, search, unreadOnly]);

  const toggleRead = async (item: InboxNotification) => {
    setBusy(true);
    try { setActionError(null); await markNotification(item.id, Boolean(item.is_read) ? false : true); await onRefresh(); }
    catch (caught) { setActionError(caught instanceof Error ? caught.message : "Notification status could not be updated."); }
    finally { setBusy(false); }
  };
  const markAll = async () => { setBusy(true); try { setActionError(null); await markAllNotifications(); await onRefresh(); } catch (caught) { setActionError(caught instanceof Error ? caught.message : "Notifications could not be marked as read."); } finally { setBusy(false); } };

  if (loading) return <div aria-label="Loading notifications" className="space-y-3">{[1,2,3].map((value) => <div className="h-24 animate-pulse rounded-xl bg-task-muted" key={value} />)}</div>;
  if (error) return <Notice tone="danger">{error} <button className="underline" onClick={() => void onRefresh()} type="button">Try again</button></Notice>;

  return (
    <section data-focus-inbox="">
      <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto]" data-focus-inbox-filters="">
        <label className="relative max-lg:col-span-2"><span className="sr-only">Search notifications</span><Search className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-task-text-muted" /><input className="task-field rounded-full pl-10" onChange={(event) => setSearch(event.target.value)} placeholder="Search title or message" value={search} /></label>
        <select aria-label="Event category" className="task-field" onChange={(event) => setEventType(event.target.value)} value={eventType}><option value="">All events</option>{eventTypes.map((event) => <option key={event} value={event}>{event.replaceAll("_", " ")}</option>)}</select>
        <select aria-label="Priority" className="task-field" onChange={(event) => setPriority(event.target.value)} value={priority}><option value="">All priorities</option>{["high","medium","low"].map((value) => <option key={value} value={value}>{value}</option>)}</select>
        <Button onClick={() => setUnreadOnly((value) => !value)} variant={unreadOnly ? "primary" : "secondary"}>{unreadOnly ? "Unread only" : "All messages"}</Button>
      <div className="contents" data-focus-inbox-actions=""><Button disabled={busy || !items.some((item) => !item.is_read)} onClick={() => void markAll()} variant="secondary"><CheckCheck className="size-4" /> Mark all read</Button></div></div>{actionError ? <div className="mb-4"><Notice tone="danger">{actionError}</Notice></div> : null}
      {filtered.length === 0 ? <div className="ds-card p-10 text-center"><Bell className="mx-auto size-10 text-task-text-muted" /><h3 className="mt-3 font-extrabold tracking-[-0.02em] text-task-text">Nothing here</h3><p className="mt-1 text-sm text-task-text-muted">No notifications match the current filters.</p></div>
        : <div className="ds-card divide-y divide-task-border/70 overflow-hidden" data-focus-inbox-list="">{filtered.slice(0,visible).map((item) => {
          const destination = notificationDestination(item.link_url);
          const unread = !item.is_read;
          const look = eventLook(typeof item.event_type === "string" ? item.event_type : "");
          const open = destination ? () => { if (unread) void toggleRead(item); onNavigate(destination); } : null;
          return <article className="flex items-start gap-3 px-4 py-3.5 sm:px-5" data-focus-row={unread ? "unread" : "read"} key={item.id}>
            <span className="relative"><IconTile icon={look.icon} size={44} tone={look.tone} />{unread ? <span className="absolute -right-0.5 -top-0.5 size-3 rounded-full bg-gold ring-2 ring-task-bg"><span className="sr-only">Unread</span></span> : null}</span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h3 className={cn("min-w-0 break-words text-[15px] leading-5 text-task-text", unread ? "font-extrabold" : "font-semibold")}>{typeof item.title === "string" ? item.title : "Notification"}</h3><time className="text-[13px] text-task-text-muted">{typeof item.created_at === "string" ? formatKolkataDateTime(item.created_at) : ""}</time></div>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-task-text-muted">{typeof item.message === "string" ? item.message : ""}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-task-text-muted"><span className="capitalize">{typeof item.event_type === "string" ? item.event_type.replaceAll("_", " ") : "system"}</span>{item.priority === "high" ? <Chip tone="rose">High</Chip> : <span className="capitalize">{typeof item.priority === "string" ? item.priority : "medium"}</span>}{open ? <button className="min-h-11 rounded-lg px-1 font-bold text-task-text hover:underline md:min-h-8" onClick={open} type="button">Open</button> : null}</div>
            </div>
            <button aria-label={unread ? "Mark read" : "Mark unread"} className="grid size-11 shrink-0 place-items-center rounded-full text-task-text-muted hover:bg-task-muted hover:text-task-text" disabled={busy} onClick={() => void toggleRead(item)} title={unread ? "Mark read" : "Mark unread"} type="button">{unread ? <CircleCheck size={22} /> : <Circle size={22} />}</button>
          </article>;
        })}</div>}
      {visible < filtered.length ? <div className="mt-4 text-center"><Button onClick={() => setVisible((value) => value + 25)} variant="secondary">Load more</Button></div> : null}
    </section>
  );
}
