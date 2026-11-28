import { useEffect, useState } from "react";
import { AlertTriangle, CalendarClock, ChevronRight, Database, PhoneOff, Sparkles, Table2, Users } from "lucide-react";
import { Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { TabBar } from "@/features/storeIntelligence/ui";
import { loadCustomerList, loadCustomerListFilters } from "./api";
import { SheetReadProblems } from "./SheetReadProblems";
import {
  CRM_HOME_PATH, CUSTOMER_MASTER_PATH, CUSTOMER_REVIEW_PATH, CUSTOMER_STANDARDS_PATH, CUSTOMER_TABLE_PATH, EMPTY_CUSTOMER_LIST_FILTERS,
  type CustomerListFilterOptions, type CustomerListFilters,
} from "@jewelos/core";

export type CrmSubsection = "home" | "list" | "table" | "standards" | "review";

/**
 * The CRM section's bar (owner 2026-11-28): Overview, Client database, Table
 * view, and for people allowed to, Clean up data and Review duplicates.
 * Permission is checked again by every RPC behind these pages.
 */
export function CrmSectionNav({ current, navigate, canClean, toReview }: {
  current: CrmSubsection; navigate: (to: string) => void; canClean: boolean; toReview: number;
}) {
  const items: { id: CrmSubsection; label: string; href: string; badge?: number | null }[] = [
    { id: "home", label: "Overview", href: CRM_HOME_PATH },
    { id: "list", label: "Client database", href: CUSTOMER_MASTER_PATH },
    { id: "table", label: "Table view", href: CUSTOMER_TABLE_PATH },
  ];
  if (canClean) items.push({ id: "standards", label: "Clean up data", href: CUSTOMER_STANDARDS_PATH });
  if (toReview || current === "review") items.push({ id: "review", label: "Review duplicates", href: CUSTOMER_REVIEW_PATH, badge: toReview || null });
  return (
    <div className="mb-3">
      <TabBar current={current} items={items} label="CRM" onSelect={(id) => navigate(items.find((item) => item.id === id)?.href ?? CRM_HOME_PATH)} />
    </div>
  );
}

/** What the bar needs: loaded once per visit, optional (the pages work without it). */
export function useCrmSectionInfo(): { canClean: boolean; toReview: number; options: CustomerListFilterOptions | null } {
  const [options, setOptions] = useState<CustomerListFilterOptions | null>(null);
  useEffect(() => {
    let current = true;
    loadCustomerListFilters("all").then((value) => { if (current) setOptions(value); }).catch(() => undefined);
    return () => { current = false; };
  }, []);
  return {
    canClean: Boolean(options?.can_view_data_quality),
    toReview: (options?.duplicates_to_review ?? 0) + (options?.same_name_to_review ?? 0) + (options?.shared_phone_to_review ?? 0),
    options,
  };
}

const count = (value: number | null | undefined) => (value ?? 0).toLocaleString("en-IN");

/** /crm: the CRM at a glance; every card opens the Client database already filtered. */
export function CrmHomeView({ options, onOpenList, navigate }: {
  options: CustomerListFilterOptions | null; onOpenList: (filters: Partial<CustomerListFilters>) => void; navigate: (to: string) => void;
}) {
  const [followUps, setFollowUps] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    loadCustomerList({ ...EMPTY_CUSTOMER_LIST_FILTERS, followUpDue: true }, 0)
      .then((value) => { if (current) setFollowUps(value.total); })
      .catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, []);
  const set = options?.with_data_problems ?? 0;
  const clients = options?.segments.buyer ?? 0;
  const leads = (options?.segments.lead ?? 0) + (options?.segments["non-buyer"] ?? 0);
  const toReview = (options?.duplicates_to_review ?? 0) + (options?.same_name_to_review ?? 0) + (options?.shared_phone_to_review ?? 0);
  const cards: { key: string; icon: typeof Users; title: string; value: string; note: string; open: () => void }[] = [
    { key: "all", icon: Users, title: "Client database", value: options ? count(options.total - set) : "…", note: "Every client and lead", open: () => onOpenList({}) },
    { key: "clients", icon: Sparkles, title: "Clients", value: options ? count(clients) : "…", note: "People who have bought", open: () => onOpenList({ segment: "buyer" }) },
    { key: "leads", icon: Users, title: "Leads", value: options ? count(leads) : "…", note: "Not bought yet", open: () => onOpenList({ segment: "lead" }) },
    { key: "follow", icon: CalendarClock, title: "Follow-ups due", value: followUps === null ? "…" : count(followUps), note: "Due today or overdue", open: () => onOpenList({ followUpDue: true }) },
    { key: "quiet", icon: PhoneOff, title: "No contact in 90 days", value: "", note: "People nobody has reached lately", open: () => onOpenList({ contact: "not_90" }) },
    { key: "problems", icon: AlertTriangle, title: "Set aside", value: options ? count(set) : "…", note: "Wrong or invalid numbers, staff, wrong data", open: () => onOpenList({ dataProblem: "any" }) },
  ];
  return (
    <section className="w-full">
      <header className="mb-3">
        <h1 className="font-display text-[1.9rem] font-semibold leading-tight text-task-text sm:text-[2.2rem]">CRM</h1>
        <p className="text-sm text-task-text-muted">Your customers at a glance. Press a card to open that list.</p>
        {options ? <SheetReadProblems items={options.import} /> : null}
      </header>
      {error ? <div className="mb-3"><Notice tone="danger">{error}</Notice></div> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(({ key, icon: Icon, title, value, note, open }) => (
          <button className="flex min-h-24 items-center gap-3 rounded-2xl border border-task-border bg-task-bg p-4 text-left hover:border-gold/60" key={key} onClick={open} type="button">
            <Icon aria-hidden className="h-6 w-6 shrink-0 text-gold" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-task-text">{title}</span>
              {value ? <span className="block font-display text-2xl font-semibold tabular-nums text-task-text">{value}</span> : null}
              <span className="block text-xs text-task-text-muted">{note}</span>
            </span>
            <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-task-text-muted" />
          </button>
        ))}
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <button className="flex min-h-14 items-center gap-3 rounded-2xl border border-task-border bg-task-bg px-4 text-left text-sm font-semibold text-task-text hover:border-gold/60" onClick={() => navigate(CUSTOMER_TABLE_PATH)} type="button">
          <Table2 aria-hidden className="h-5 w-5 text-gold" />Table view: any columns, any filters
        </button>
        {options?.can_view_data_quality ? (
          <button className="flex min-h-14 items-center gap-3 rounded-2xl border border-task-border bg-task-bg px-4 text-left text-sm font-semibold text-task-text hover:border-gold/60" onClick={() => navigate(CUSTOMER_STANDARDS_PATH)} type="button">
            <Database aria-hidden className="h-5 w-5 text-gold" />Clean up data{toReview ? ` · ${count(toReview)} duplicates to review` : ""}
          </button>
        ) : null}
      </div>
    </section>
  );
}
