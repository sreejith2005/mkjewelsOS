import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TabBar } from "@/features/storeIntelligence/ui";
import { loadCustomerList } from "./api";
import { loadSharedListFilters } from "./crmSession";
import { CrmPageHeader, ErrorPanel, KeyFact, Panel } from "./crmUi";
import { DataHealth, dataHealthOf } from "./SheetReadProblems";
import { formatDateTime } from "./format";
import {
  CRM_HOME_PATH, CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_DATA_PROBLEMS, CUSTOMER_MASTER_PATH, CUSTOMER_REVIEW_PATH, CUSTOMER_STANDARDS_PATH, CUSTOMER_TABLE_PATH,
  EMPTY_CUSTOMER_LIST_FILTERS, type CustomerListFilterOptions, type CustomerListFilters,
} from "@jewelos/core";

export type CrmSubsection = "home" | "list" | "table" | "standards" | "review";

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
 * The CRM's one bar (owner brief 2026-12-04): Client database first (where
 * CRM opens), Table view, Clean up data and Review duplicates for people
 * allowed, and Overview last. Every RPC behind these pages checks permission
 * again; this bar only hides what a person cannot open.
 */
export function CrmSectionNav({ current, navigate, info }: { current: CrmSubsection; navigate: (to: string) => void; info: CrmSectionInfo }) {
  const items: { id: CrmSubsection; label: string; href: string; badge?: number | null }[] = [
    { id: "list", label: "Client database", href: CUSTOMER_MASTER_PATH },
    { id: "table", label: "Table view", href: CUSTOMER_TABLE_PATH },
  ];
  if (info.canClean || current === "standards") items.push({ id: "standards", label: "Clean up data", href: CUSTOMER_STANDARDS_PATH });
  if (info.canReview || current === "review") items.push({ id: "review", label: "Review duplicates", href: CUSTOMER_REVIEW_PATH, badge: info.toReview || null });
  items.push({ id: "home", label: "Overview", href: CRM_HOME_PATH });
  return (
    <div className="mb-3 border-b border-task-border">
      <TabBar current={current} items={items} label="CRM" onSelect={(id) => navigate(items.find((item) => item.id === id)?.href ?? CUSTOMER_MASTER_PATH)} />
    </div>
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

/** A row that opens a filtered list or another CRM page. */
function DrillRow({ label, value, note, onOpen }: { label: string; value?: ReactNode; note?: string; onOpen: () => void }) {
  return (
    <li className="border-b border-task-border last:border-b-0">
      <button className="flex min-h-11 w-full items-center gap-3 py-2 text-left hover:text-gold-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onOpen} type="button">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-task-text">{label}</span>
          {note ? <span className="block truncate text-xs text-task-text-muted">{note}</span> : null}
        </span>
        {value !== undefined ? <span className="shrink-0 text-sm font-semibold tabular-nums text-task-text">{value}</span> : null}
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-task-text-muted" />
      </button>
    </li>
  );
}

/**
 * /crm, the Overview: what needs attention and how the data stands, from the
 * counts the section already reads plus one count of follow-ups due. Every
 * row opens the Client database with exactly that filter.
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
  const clientShare = clients + leads > 0 ? Math.round((clients / (clients + leads)) * 1000) / 10 : 0;
  const reviews: { key: string; label: string; value: number | null | undefined }[] = [
    { key: "possible", label: "Possibly same person", value: options?.duplicates_to_review },
    { key: "same_name", label: "Same name, different numbers", value: options?.same_name_to_review },
    { key: "shared_phone", label: "One number, different names", value: options?.shared_phone_to_review },
  ];
  const franchises = options?.franchises ?? [];
  const pending = <span className="text-task-text-muted">…</span>;

  return (
    <section className="w-full">
      <CrmPageHeader actions={options ? <DataHealth items={options.import} /> : null} meta={
        options ? <>{count(people)} people in the database{health?.lastRead ? ` · sheets last read ${formatDateTime(health.lastRead)}` : ""}</> : "Loading the counts…"
      } title="CRM overview" />

      <dl className="mb-3 grid grid-cols-2 overflow-hidden rounded-xl border border-task-border bg-task-bg sm:grid-cols-3 lg:grid-cols-5 [&>div]:border-task-border sm:[&>div:not(:first-child)]:border-l">
        <KeyFact hint="Clients and leads" label="People" value={options ? count(people) : pending} />
        <KeyFact hint="Bought (billing data)" label="Clients" value={options ? count(clients) : pending} />
        <KeyFact hint="Not bought yet" label="Leads" value={options ? count(leads) : pending} />
        <KeyFact hint="Today or overdue" label="Follow-ups due" tone={followUps ? "danger" : undefined} value={followUps === null ? (error ? "Unavailable" : pending) : count(followUps)} />
        <KeyFact hint="Data problems" label="Set aside" value={options ? count(setAside) : pending} />
      </dl>
      {error ? <div className="mb-3"><ErrorPanel message={`Follow-ups due could not be counted: ${error}`} onRetry={() => setAttempt((value) => value + 1)} /></div> : null}

      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title="Needs attention">
          <ul>
            <DrillRow label="Follow-ups due" note="Due today or overdue" onOpen={() => onOpenList({ followUpDue: true })} value={followUps === null ? undefined : count(followUps)} />
            <DrillRow label="No contact in 90 days" note="Nobody has reached them lately" onOpen={() => onOpenList({ contact: "not_90" })} />
            <DrillRow label="Not spoken to yet" note="Leads no one has reached" onOpen={() => onOpenList({ lifecycleStage: "lead" })} />
            {info.canReview ? <DrillRow label="Duplicates to review" onOpen={() => navigate(CUSTOMER_REVIEW_PATH)} value={count(info.toReview)} /> : null}
            {info.canClean ? <DrillRow label="Clean up data" note="Spellings and values to standardize" onOpen={() => navigate(CUSTOMER_STANDARDS_PATH)} /> : null}
          </ul>
        </Panel>

        <Panel title="Clients and leads">
          {options ? (
            <div className="py-2">
              <div aria-hidden className="flex h-2.5 overflow-hidden rounded-full bg-task-muted">
                <span className="block h-full bg-success" style={{ width: `${clientShare}%` }} />
                <span className="block h-full flex-1 bg-gold/60" />
              </div>
              <ul className="mt-2">
                <DrillRow label="Clients" note={`${clientShare.toLocaleString("en-IN")}% of the main list`} onOpen={() => onOpenList({ segment: "buyer" })} value={count(clients)} />
                <DrillRow label="Leads" note={`${(Math.round((100 - clientShare) * 10) / 10).toLocaleString("en-IN")}% of the main list`} onOpen={() => onOpenList({ segment: "lead" })} value={count(leads)} />
                <DrillRow label="Everyone" onOpen={() => onOpenList({})} value={count(people)} />
              </ul>
            </div>
          ) : <p className="py-3 text-sm text-task-text-muted">Loading…</p>}
        </Panel>

        <Panel title="Duplicate reviews">
          {info.canReview ? (
            <ul>{reviews.map((item) => (
              <DrillRow key={item.key} label={item.label} onOpen={() => navigate(CUSTOMER_REVIEW_PATH)} value={typeof item.value === "number" ? count(item.value) : "–"} />
            ))}</ul>
          ) : <p className="py-3 text-sm text-task-text-muted">{options ? "Reviewing duplicates needs the permission Review duplicate customers." : "Loading…"}</p>}
        </Panel>

        <Panel className="lg:col-span-2" title="Data quality">
          {options ? (
            <ul className="grid gap-x-6 sm:grid-cols-2">
              <DrillRow label="All data problems" note="Set aside from the main list" onOpen={() => onOpenList({ dataProblem: "any" })} value={count(setAside)} />
              {CUSTOMER_DATA_PROBLEMS.filter((key) => (options.data_problems?.[key] ?? 0) > 0).map((key) => (
                <DrillRow key={key} label={CUSTOMER_DATA_PROBLEM_LABELS[key]} onOpen={() => onOpenList({ dataProblem: key })} value={count(options.data_problems?.[key])} />
              ))}
            </ul>
          ) : <p className="py-3 text-sm text-task-text-muted">Loading…</p>}
        </Panel>

        <Panel title="Data sources">
          {health ? (
            <div className="py-2 text-sm">
              <p className={cn("font-semibold", health.attention ? "text-danger" : health.known ? "text-success" : "text-task-text-muted")}>{health.summary}</p>
              <p className="mt-1 text-xs text-task-text-muted">
                {health.total} sheet{health.total === 1 ? "" : "s"} read
                {health.lastOk ? ` · last good read ${formatDateTime(health.lastOk)}` : ""}
              </p>
              {health.attention ? <div className="mt-2"><DataHealth items={options?.import ?? []} /></div> : null}
            </div>
          ) : <p className="py-3 text-sm text-task-text-muted">Loading…</p>}
        </Panel>

        {franchises.length > 1 ? (
          <Panel className="lg:col-span-3" title="Franchises">
            <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
              {franchises.map((item) => <DrillRow key={item.id} label={item.name} note="Open this franchise's clients and leads" onOpen={() => onOpenList({ franchise: item.id })} />)}
            </ul>
          </Panel>
        ) : null}
      </div>
    </section>
  );
}
