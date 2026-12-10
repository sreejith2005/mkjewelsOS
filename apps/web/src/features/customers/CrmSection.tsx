import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, BadgeCheck, CalendarClock, CheckCircle2, ChevronRight, CopyCheck, Gem, LayoutDashboard, PhoneOff, ShieldAlert, Sparkles, Store, Table2, UserPlus, Users, type LucideIcon } from "lucide-react";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadCustomerList } from "./api";
import { loadSharedListFilters } from "./crmSession";
import { compactCount, CrmPageHeader, ErrorPanel, Panel, SkeletonRows } from "./crmUi";
import { DataHealth, dataHealthOf } from "./SheetReadProblems";
import { formatDateTime } from "./format";
import {
  CRM_OVERVIEW_PATH, CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_DATA_PROBLEMS, CUSTOMER_MASTER_PATH, CUSTOMER_REVIEW_PATH, CUSTOMER_STANDARDS_PATH, CUSTOMER_TABLE_PATH,
  CUSTOMER_VERIFIED_PATH, EMPTY_CUSTOMER_LIST_FILTERS, type CustomerListFilterOptions, type CustomerListFilters,
} from "@jewelos/core";

export type CrmSubsection = "home" | "list" | "table" | "verified" | "standards" | "review";

/** What the section bar and Overview know about the person's access and the queues. */
export type CrmSectionInfo = Readonly<{
  canClean: boolean;
  /** The person may review duplicates: the server returns the counts only to them (null otherwise). */
  canReview: boolean;
  toReview: number;
  options: CustomerListFilterOptions | null;
}>;

/** Pairs waiting across the three duplicate reviews; null counts (no permission) add nothing. */
export function reviewCount(options: CustomerListFilterOptions | null): number {
  return (options?.duplicates_to_review ?? 0) + (options?.same_name_to_review ?? 0) + (options?.shared_phone_to_review ?? 0);
}

/**
 * The CRM's one bar (owner brief 2026-12-04, order revised 2026-12-07):
 * Overview first, then the Client database (where the menu opens), Table
 * view, and Clean up data and Review duplicates for people allowed. The
 * items share the full width equally, with a short label on a phone. Every
 * RPC behind these pages checks permission again; this bar only hides what
 * a person cannot open.
 */
export function CrmSectionNav({ current, navigate, info }: { current: CrmSubsection; navigate: (to: string) => void; info: CrmSectionInfo }) {
  const items: { id: CrmSubsection; label: string; short: string; href: string; Icon: LucideIcon; badge?: number | null }[] = [
    { id: "home", label: "Overview", short: "Overview", href: CRM_OVERVIEW_PATH, Icon: LayoutDashboard },
    { id: "list", label: "Client database", short: "Clients", href: CUSTOMER_MASTER_PATH, Icon: Users },
    { id: "table", label: "Table view", short: "Table", href: CUSTOMER_TABLE_PATH, Icon: Table2 },
    { id: "verified", label: "Verified data", short: "Verified", href: CUSTOMER_VERIFIED_PATH, Icon: BadgeCheck },
  ];
  if (info.canClean || current === "standards") items.push({ id: "standards", label: "Clean up data", short: "Clean up", href: CUSTOMER_STANDARDS_PATH, Icon: Sparkles });
  if (info.canReview || current === "review") items.push({ id: "review", label: "Review duplicates", short: "Duplicates", href: CUSTOMER_REVIEW_PATH, Icon: CopyCheck, badge: info.toReview || null });
  return (
    <nav aria-label="CRM" className="-mx-4 mb-5 border-b border-task-border px-4 sm:-mx-6 sm:px-6">
      <ul className="grid auto-cols-fr grid-flow-col">
        {items.map(({ id, label, short, href, Icon, badge }) => {
          const active = id === current;
          return (
            <li className="min-w-0" key={id}>
              <a aria-current={active ? "page" : undefined} aria-label={badge ? `${label}, ${badge.toLocaleString("en-IN")} waiting` : label} className={cn(
                "relative -mb-px flex min-h-14 w-full flex-col items-center justify-center gap-0.5 border-b-2 px-1 py-1.5 text-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none sm:min-h-12 sm:flex-row sm:gap-2 sm:px-3",
                active ? "border-gold text-task-text" : "border-transparent text-task-text-muted hover:border-task-border hover:text-task-text",
              )} href={href} onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                event.preventDefault();
                if (!active) navigate(href);
              }}>
                <Icon aria-hidden className={cn("h-5 w-5 shrink-0 sm:h-[18px] sm:w-[18px]", active && "text-gold-secondary")} />
                <span className="max-w-full truncate text-[11px] font-semibold sm:text-sm"><span className="lg:hidden">{short}</span><span className="hidden lg:inline">{label}</span></span>
                {badge ? <span className="absolute right-1 top-1 rounded-full bg-gold px-1.5 text-[10px] font-bold leading-4 text-on-gold sm:static sm:text-[11px]">{compactCount(badge)}</span> : null}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Loaded once per visit and shared with the Client database's own read of the same counts. */
export function useCrmSectionInfo(): CrmSectionInfo {
  const [options, setOptions] = useState<CustomerListFilterOptions | null>(null);
  useEffect(() => {
    let current = true;
    loadSharedListFilters("all").then((value) => { if (current) setOptions(value); }).catch(() => undefined);
    return () => { current = false; };
  }, []);
  const canReview = [options?.duplicates_to_review, options?.same_name_to_review, options?.shared_phone_to_review].some((value) => typeof value === "number");
  return { canClean: Boolean(options?.can_view_data_quality), canReview, toReview: reviewCount(options), options };
}

const count = (value: number | null | undefined) => (value ?? 0).toLocaleString("en-IN");
const percent = (part: number, whole: number) => whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

/** A headline number that opens the list behind it. */
function StatTile({ label, value, caption, Icon, tone, onOpen }: {
  label: string; value: ReactNode; caption?: string | undefined; Icon: LucideIcon; tone?: "danger" | undefined; onOpen: () => void;
}) {
  return (
    <button className="group flex min-w-0 flex-col gap-3 p-4 text-left transition-colors hover:bg-task-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none sm:p-5" onClick={onOpen} type="button">
      <span className="flex items-center justify-between gap-2">
        <span className={cn("grid size-10 place-items-center rounded-xl", tone === "danger" ? "bg-danger/10 text-danger" : "bg-gold/15 text-gold-secondary")}><Icon aria-hidden className="h-5 w-5" /></span>
        <ChevronRight aria-hidden className="h-4 w-4 text-task-text-muted transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </span>
      <span className="min-w-0">
        <span className={cn("block truncate text-2xl font-semibold tabular-nums leading-tight sm:text-3xl", tone === "danger" ? "text-danger" : "text-task-text")}>{value}</span>
        <span className="mt-0.5 block truncate text-sm font-medium text-task-text">{label}</span>
        {caption ? <span className="block truncate text-xs text-task-text-muted">{caption}</span> : null}
      </span>
    </button>
  );
}

/** A labelled value with a bar for its size against the largest in its group. */
function BarRow({ label, value, max, onOpen }: { label: string; value: number; max: number; onOpen: () => void }) {
  const width = max > 0 ? Math.max(2, (value / max) * 100) : 0;
  return (
    <li>
      <button className="group block w-full rounded-lg px-2 py-2 text-left hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onOpen} title={`${label}: ${count(value)}`} type="button">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-sm font-medium text-task-text">{label}</span>
          <span className="shrink-0 text-sm font-semibold tabular-nums text-task-text">{count(value)}</span>
        </span>
        <span aria-hidden className="mt-1.5 block h-2 overflow-hidden rounded-full bg-task-muted">
          <span className="block h-full rounded-full bg-gold" style={{ width: `${width}%` }} />
        </span>
      </button>
    </li>
  );
}

/** A thing to act on: icon, label, its count, and where it leads. */
function ActionRow({ label, value, Icon, onOpen, tone }: { label: string; value?: ReactNode; Icon: LucideIcon; onOpen: () => void; tone?: "danger" | undefined }) {
  return (
    <li>
      <button className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onOpen} type="button">
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", tone === "danger" ? "bg-danger/10 text-danger" : "bg-task-muted text-task-text")}><Icon aria-hidden className="h-[18px] w-[18px]" /></span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-task-text">{label}</span>
        {value !== undefined ? <span className={cn("shrink-0 text-sm font-semibold tabular-nums", tone === "danger" ? "text-danger" : "text-task-text")}>{value}</span> : null}
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-task-text-muted" />
      </button>
    </li>
  );
}

/**
 * /crm, the Overview: the numbers that matter at a glance, each opening the
 * Client database with exactly that filter, from the counts the section
 * already reads plus one count of follow-ups due.
 */
export function CrmHomeView({ info, onOpenList, navigate }: {
  info: CrmSectionInfo; onOpenList: (filters: Partial<CustomerListFilters>) => void; navigate: (to: string) => void;
}) {
  const { options } = info;
  const [followUps, setFollowUps] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setError(null);
    loadCustomerList({ ...EMPTY_CUSTOMER_LIST_FILTERS, followUpDue: true }, 0)
      .then((value) => { if (current) setFollowUps(value.total); })
      .catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [attempt]);
  const setAside = options?.with_data_problems ?? 0;
  const clients = options?.segments.buyer ?? 0;
  const leads = (options?.segments.lead ?? 0) + (options?.segments["non-buyer"] ?? 0);
  const people = options ? options.total - setAside : null;
  const health = options ? dataHealthOf(options.import) : null;
  const clientShare = percent(clients, clients + leads);
  const reviews = [
    { key: "possible", label: "Possibly same person", value: options?.duplicates_to_review },
    { key: "same_name", label: "Same name, different numbers", value: options?.same_name_to_review },
    { key: "shared_phone", label: "One number, different names", value: options?.shared_phone_to_review },
  ].filter((item): item is { key: string; label: string; value: number } => typeof item.value === "number");
  const problems = options ? CUSTOMER_DATA_PROBLEMS.map((key) => ({ key, label: CUSTOMER_DATA_PROBLEM_LABELS[key], value: options.data_problems?.[key] ?? 0 })).filter((item) => item.value > 0).sort((a, b) => b.value - a.value) : [];
  const franchises = options?.franchises ?? [];
  const pending = <span className="inline-block h-7 w-20 animate-pulse rounded bg-task-muted align-middle motion-reduce:animate-none" />;

  return (
    <section className="w-full">
      <CrmPageHeader actions={options ? <DataHealth items={options.import} /> : null} meta={
        options ? <>{count(people)} people{health?.lastRead ? ` · sheets read ${formatDateTime(health.lastRead)}` : ""}</> : "Loading the counts…"
      } title="CRM overview" />

      <div className="mb-6 grid grid-cols-2 divide-task-border border-y border-task-border max-lg:[&>*:nth-child(-n+2)]:border-b max-lg:[&>*:nth-child(odd)]:border-r lg:grid-cols-4 lg:divide-x">
        <StatTile Icon={Users} caption="Clients and leads" label="People" onOpen={() => onOpenList({})} value={options ? count(people) : pending} />
        <StatTile Icon={Gem} caption={options ? `${clientShare.toLocaleString("en-IN")}% have bought` : undefined} label="Clients" onOpen={() => onOpenList({ segment: "buyer" })} value={options ? count(clients) : pending} />
        <StatTile Icon={UserPlus} caption="Not bought yet" label="Leads" onOpen={() => onOpenList({ segment: "lead" })} value={options ? count(leads) : pending} />
        <StatTile Icon={CalendarClock} caption="Today or overdue" label="Follow-ups due" onOpen={() => onOpenList({ followUpDue: true })} tone={followUps ? "danger" : undefined}
          value={followUps === null ? (error ? "—" : pending) : count(followUps)} />
      </div>
      {error ? <div className="mb-4"><ErrorPanel message={`Follow-ups due could not be counted: ${error}`} onRetry={() => setAttempt((value) => value + 1)} /></div> : null}

      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-3">
        <Panel title="Clients and leads">
          {options ? (
            <div className="py-2">
              <div aria-hidden className="flex h-3 gap-0.5 overflow-hidden rounded-full">
                <span className="block h-full rounded-l-full bg-gold" style={{ width: `${clientShare}%` }} />
                <span className="block h-full flex-1 rounded-r-full bg-task-text-muted/30" />
              </div>
              <ul className="mt-4 grid grid-cols-2 gap-3">
                <li><button className="w-full rounded-lg p-2 text-left hover:bg-task-muted/60" onClick={() => onOpenList({ segment: "buyer" })} type="button">
                  <span className="flex items-center gap-2 text-sm text-task-text-muted"><span aria-hidden className="size-2.5 rounded-full bg-gold" />Clients</span>
                  <span className="mt-1 block text-xl font-semibold tabular-nums text-task-text">{clientShare.toLocaleString("en-IN")}%</span>
                  <span className="block text-xs tabular-nums text-task-text-muted">{count(clients)}</span>
                </button></li>
                <li><button className="w-full rounded-lg p-2 text-left hover:bg-task-muted/60" onClick={() => onOpenList({ segment: "lead" })} type="button">
                  <span className="flex items-center gap-2 text-sm text-task-text-muted"><span aria-hidden className="size-2.5 rounded-full bg-task-text-muted/30" />Leads</span>
                  <span className="mt-1 block text-xl font-semibold tabular-nums text-task-text">{(Math.round((100 - clientShare) * 10) / 10).toLocaleString("en-IN")}%</span>
                  <span className="block text-xs tabular-nums text-task-text-muted">{count(leads)}</span>
                </button></li>
              </ul>
            </div>
          ) : <SkeletonRows label="Loading" rows={3} />}
        </Panel>

        <Panel title="Needs attention">
          <ul className="-mx-2">
            <ActionRow Icon={CalendarClock} label="Follow-ups due" onOpen={() => onOpenList({ followUpDue: true })} tone={followUps ? "danger" : undefined} value={followUps === null ? undefined : count(followUps)} />
            <ActionRow Icon={PhoneOff} label="No contact in 90 days" onOpen={() => onOpenList({ contact: "not_90" })} />
            <ActionRow Icon={UserPlus} label="Not spoken to yet" onOpen={() => onOpenList({ lifecycleStage: "lead" })} />
            <ActionRow Icon={BadgeCheck} label="Verified customers" onOpen={() => onOpenList({ verification: "checked" })}
              value={options?.verification ? count((options.verification.verified ?? 0) + (options.verification.partial ?? 0)) : undefined} />
            <ActionRow Icon={ShieldAlert} label="Set aside (data problems)" onOpen={() => onOpenList({ dataProblem: "any" })} value={options ? count(setAside) : undefined} />
            {info.canClean ? <ActionRow Icon={Sparkles} label="Clean up data" onOpen={() => navigate(CUSTOMER_STANDARDS_PATH)} /> : null}
          </ul>
        </Panel>

        <Panel action={info.canReview ? <button className="text-sm font-semibold text-gold-secondary hover:underline" onClick={() => navigate(CUSTOMER_REVIEW_PATH)} type="button">Open</button> : undefined} count={info.canReview ? compactCount(info.toReview) : undefined} title="Duplicates to review">
          {info.canReview ? (
            <ul className="-mx-2">{reviews.map((item) => <BarRow key={item.key} label={item.label} max={Math.max(...reviews.map((row) => row.value))} onOpen={() => navigate(CUSTOMER_REVIEW_PATH)} value={item.value} />)}</ul>
          ) : <p className="py-3 text-sm text-task-text-muted">{options ? "Needs the permission Review duplicate customers." : "Loading…"}</p>}
        </Panel>

        <Panel className="lg:col-span-2" count={options ? count(setAside) : undefined} title="Data problems">
          {options ? problems.length ? (
            <ul className="-mx-2 grid gap-x-6 sm:grid-cols-2">{problems.map((item) => <BarRow key={item.key} label={item.label} max={problems[0]!.value} onOpen={() => onOpenList({ dataProblem: item.key })} value={item.value} />)}</ul>
          ) : <p className="py-3 text-sm text-task-text-muted">No data problems.</p> : <SkeletonRows label="Loading" rows={3} />}
        </Panel>

        <Panel title="Sheets">
          {health ? (
            <div className="flex items-start gap-3 py-2">
              <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl", health.attention ? "bg-danger/10 text-danger" : "bg-success/10 text-success")}>
                {health.attention ? <AlertTriangle aria-hidden className="h-5 w-5" /> : <CheckCircle2 aria-hidden className="h-5 w-5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold text-task-text">{health.summary}</p>
                <p className="mt-0.5 text-xs text-task-text-muted">{health.total} sheet{health.total === 1 ? "" : "s"}{health.lastOk ? ` · last good read ${formatDateTime(health.lastOk)}` : ""}</p>
                {health.attention ? <div className="mt-2"><DataHealth items={options?.import ?? []} /></div> : null}
              </div>
            </div>
          ) : <SkeletonRows label="Loading" rows={2} />}
        </Panel>

        {franchises.length > 1 ? (
          <Panel className="lg:col-span-3" title="Franchises">
            <ul className="grid gap-3 py-1 sm:grid-cols-2 lg:grid-cols-4">
              {franchises.map((item) => (
                <li key={item.id}>
                  <button className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-task-muted/60" onClick={() => onOpenList({ franchise: item.id })} type="button">
                    <span className="grid size-9 place-items-center rounded-lg bg-gold/15 text-gold-secondary"><Store aria-hidden className="h-[18px] w-[18px]" /></span>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-task-text">{item.name}</span>
                    <ChevronRight aria-hidden className="h-4 w-4 text-task-text-muted" />
                  </button>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}
      </div>
    </section>
  );
}
