import { VerificationBadge } from "@/features/customers/CustomerVerificationPanel";
import { useVerifyStatuses } from "@/features/customers/useVerifyStatuses";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { crmInteractionPath, crmCustomerPath, currentCrmStore, isMaskedPhone, type CrmStore } from "@jewelos/core";
import { errorMessage } from "@/lib/format";
import { Avatar } from "@/components/kit";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime } from "@/features/customers/format";
import { EmptyState, ErrorPanel, Pill, SkeletonRows } from "@/features/customers/crmUi";
import { loadCrmWorkspace, type CrmVisitRow, type CrmWorkspaceInfo } from "./api";
import { KeptOutTag } from "@/features/customers/KeptOutTag";

/** Each CRM's opening read, shared by its pages for this visit. */
const cached = new Map<CrmStore, Promise<CrmWorkspaceInfo>>();
export function resetCrmWorkspaceCache(): void { cached.clear(); }

export function useCrmWorkspace(): { info: CrmWorkspaceInfo | null; error: string | null; reload: () => void } {
  const [info, setInfo] = useState<CrmWorkspaceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true;
    const store = currentCrmStore();
    const read = cached.get(store) ?? loadCrmWorkspace();
    cached.set(store, read);
    read.then((value) => { if (alive) { setInfo(value); setError(null); } })
      .catch((caught: unknown) => { if (cached.get(store) === read) cached.delete(store); if (alive) setError(errorMessage(caught)); });
    return () => { alive = false; };
  }, [round]);
  return { info, error, reload: () => { cached.clear(); setRound((value) => value + 1); } };
}

/**
 * A server read that follows its inputs: the newest request wins, an older
 * answer arriving late is dropped, and the previous rows stay on screen while
 * the next page loads.
 */
export function useServerRead<T>(load: () => Promise<T>, deps: readonly unknown[]): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [round, setRound] = useState(0);
  const latest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    const ticket = ++latest.current;
    setLoading(true);
    loadRef.current()
      .then((value) => { if (ticket === latest.current) { setData(value); setError(null); } })
      .catch((caught: unknown) => { if (ticket === latest.current) setError(errorMessage(caught)); })
      .finally(() => { if (ticket === latest.current) setLoading(false); });
    // The caller lists what the read depends on.
  }, [...deps, round]);
  const reload = useCallback(() => setRound((value) => value + 1), []);
  return { data, error, loading, reload };
}

/** A value that settles after typing stops, so a search is sent once. */
export function useDebounced<T>(value: T, delay = 350): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** Today in India as YYYY-MM-DD. */
export function indiaToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** The day in India `days` before today (yyyy-mm-dd). */
export function indiaDaysAgo(days: number): string {
  return new Date(new Date(`${indiaToday()}T12:00:00+05:30`).getTime() - days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** A phone number as people read it: +91 98200 12345. */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return "—";
  if (isMaskedPhone(phone)) return phone;
  if (/^91\d{10}$/.test(phone)) return `+91 ${phone.slice(2, 7)} ${phone.slice(7)}`;
  return `+${phone}`;
}

export function Loading({ label }: { label: string }) {
  return <SkeletonRows label={label} rows={5} />;
}

/** A link inside the app that keeps new-tab clicks working. */
export function AppLink({ href, navigate, children, className }: { href: string; navigate: (to: string) => void; children: ReactNode; className?: string }) {
  return (
    <a className={cn("font-semibold text-task-text underline-offset-2 hover:text-gold-secondary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", className)}
      href={href} onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        navigate(href);
      }}>{children}</a>
  );
}

/** A visit as one row on a computer and a card on a phone, with the client and visit links. */
export function VisitRows({ rows, navigate, extra, empty, statusLabel }: {
  rows: readonly CrmVisitRow[]; navigate: (to: string) => void; extra?: (row: CrmVisitRow) => ReactNode; empty: string;
  /** The visit status in plain words; as recorded without it. */
  statusLabel?: ((status: string) => string | null) | undefined;
}) {
  const verified = useVerifyStatuses(rows.map((row) => row.client_code));
  if (!rows.length) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-task-border">
      {rows.map((row) => (
        <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 py-3 text-sm lg:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1.4fr)] lg:items-center lg:gap-3" key={`${row.interaction_code}-${row.client_code}`}>
          <span className="col-span-2 flex min-w-0 items-center gap-3 lg:col-span-1"><Avatar name={row.client_name || row.client_code} size={42} /><span className="min-w-0">
            <AppLink className="text-[15px] font-bold" href={crmCustomerPath(row.client_code)} navigate={navigate}>{row.client_name || row.client_code}</AppLink>
            <VerificationBadge className="ml-1.5 h-5 align-middle" status={verified[row.client_code]} /><KeptOutTag className="ml-1.5 align-middle" code={row.client_code} />
            <span className="block truncate text-xs text-task-text-muted">{row.client_code}{row.phone ? ` · ${formatPhone(row.phone)}` : ""}</span></span>
          </span>
          <span className="text-task-text-muted lg:text-task-text">
            {row.interaction_code ? <AppLink className="font-normal" href={crmInteractionPath(row.interaction_code, row.client_code)} navigate={navigate}>{formatDateTime(row.occurred_at)}</AppLink> : <>Added {formatDate(row.occurred_at)}</>}
          </span>
          <span className="truncate text-task-text-muted">{row.branch}</span>
          <span className="col-span-2 truncate text-task-text-muted lg:col-span-1">CRM {row.crm} · {row.salesperson}</span>
          <span className="col-span-2 flex min-w-0 flex-wrap items-center gap-1.5 lg:col-span-1">
            {row.status ? <Pill tone="neutral">{statusLabel?.(row.status) ?? row.status}</Pill> : row.interaction_code ? <Pill tone="muted">No status</Pill> : null}
            {extra?.(row)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Lifecycle extras of a visit row (conversion, age, repeat gap). */
export function LifecycleExtra({ row }: { row: CrmVisitRow }) {
  return (
    <>
      {row.is_new !== undefined ? <Pill tone={row.is_new ? "gold" : "muted"}>{row.is_new ? "New client" : "Known client"}</Pill> : null}
      {row.conversion_day ? <Pill tone="success">Bought {formatDate(row.conversion_day)} · {row.days_to_convert} d</Pill> : null}
      {row.age_days !== undefined && row.age_days !== null ? <Pill tone="warning">Open {row.age_days} d</Pill> : null}
      {row.gap_days !== undefined && row.gap_days !== null ? <Pill tone="muted">{row.gap_days} d since last purchase</Pill> : null}
    </>
  );
}

/** A read's failure with Retry, or its rows. */
export function ReadState({ error, loading, hasData, onRetry, label, children }: {
  error: string | null; loading: boolean; hasData: boolean; onRetry: () => void; label: string; children: ReactNode;
}) {
  if (error && !hasData) return <ErrorPanel message={error} onRetry={onRetry} retrying={loading} />;
  if (!hasData) return <Loading label={label} />;
  return <div aria-busy={loading} className={cn(loading && "opacity-70 transition-opacity motion-reduce:transition-none")}>{error ? <div className="mb-2"><ErrorPanel message={error} onRetry={onRetry} retrying={loading} /></div> : null}{children}</div>;
}
