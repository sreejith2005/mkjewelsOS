import { VerificationBadge } from "@/features/customers/CustomerVerificationPanel";
import type { ReactNode } from "react";
import { ChevronDown, ExternalLink, Sparkles } from "lucide-react";
import { customerInteractionPath, customerProfilePath, customerTags, daysAgoLabel } from "@jewelos/core";
import { Notice } from "@/components/ui";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CustomerClientPage, CustomerTimelineEntry } from "@/features/customers/api";
import { loadCrmClientContext, type CrmClientContext as ClientContext } from "./api";
import { channelLabel, followUpLabel, formatDate } from "@/features/customers/format";
import { Pill } from "@/features/customers/crmUi";
import { useServerRead } from "./CrmShared";


// Small readers kept here so the walk-in form does not load the profile screen's code.
const text = (page: CustomerClientPage, key: string) => { const value = page.client[key]; return typeof value === "string" && value ? value : null; };
const count = (page: CustomerClientPage, key: string) => { const value = page.client[key]; return typeof value === "number" ? value : 0; };
/** A profile field as the customer page shows it: the standardized value, else the current answer. */
function fact(page: CustomerClientPage, key: string): string | null {
  const standard = page.standards?.[key]?.value;
  if (standard) return Array.isArray(standard) ? standard.join(", ") : String(standard);
  return page.answers.find((answer) => answer.field_key === key && answer.is_current)?.value ?? null;
}


/** What a contact was about, in a few words: its outcome, else its purpose. */
function contactTitle(entry: CustomerTimelineEntry): string {
  return entry.outcome ? titleCase(entry.outcome) : entry.purpose ? titleCase(entry.purpose) : entry.successful ? "Reached" : "Not reached";
}

/**
 * Background on a known client for the person filling the walk-in form (owner
 * brief 2026-12-07): the latest contacts, last purchase, follow-ups and what
 * they looked at. It reads only, sits beside the form (folded on a phone) and
 * opens the profile in a new tab so the form and its draft stay put.
 */
export function CrmClientContext({ clientCode }: { clientCode: string }) {
  const read = useServerRead(() => loadCrmClientContext(clientCode), [clientCode]);
  if (read.error) return null; // Background only: the form works without it.
  const latest = read.data?.latest[0];
  const headline = latest ? `${channelLabel(latest.channel)} ${daysAgoLabel(latest.occurred_at) ?? formatDate(latest.occurred_at)}: ${contactTitle(latest)}` : null;
  return (
    <aside aria-label="About this client" className="rounded-xl border border-task-border bg-task-bg">
      <details className="group" open={typeof window === "undefined" || !window.matchMedia || window.matchMedia("(min-width: 1024px)").matches}>
        <summary className="flex cursor-pointer list-none items-start gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <Sparkles aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-task-text">About this client</span>
            <span className="block truncate text-xs text-task-text-muted">{read.loading && !read.data ? "Loading their history…" : headline ?? "No earlier contacts"}</span>
          </span>
          <ChevronDown aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-task-text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
        </summary>
        {read.data ? <ContextBody context={read.data} clientCode={clientCode} /> : null}
      </details>
    </aside>
  );
}

function ContextBody({ context, clientCode }: { context: ClientContext; clientCode: string }) {
  const { page, latest } = context;
  const lastPurchase = text(page, "last_purchase_at");
  const ticket = fact(page, "client_category");
  const salesperson = fact(page, "salesperson");
  const store = fact(page, "store");
  const open = page.follow_ups.filter((item) => item.status === "pending").sort((a, b) => a.due_at.localeCompare(b.due_at));
  const next = open[0];
  const overdue = !!next && new Date(next.due_at).getTime() < Date.now();
  const looked = [...new Set(page.products.map((item) => item.category ?? item.code).filter((item): item is string => !!item))].slice(0, 4);
  const tags = (page.tags ?? []).filter((key) => !key.startsWith("store:"));
  const doNotContact = page.archive_reason === "do_not_contact";
  const doNotCall = page.client.do_not_call === true && !doNotContact;
  return (
    <div className="space-y-4 border-t border-task-border px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <VerificationBadge status={page.verification?.status} />
        {customerTags(text(page, "segment"), tags).slice(0, 4).map((tag) => <Pill key={tag.key} tone={tag.tone === "danger" ? "danger" : tag.tone === "client" ? "success" : tag.tone.startsWith("tier") || tag.tone === "gold" ? "gold" : "muted"}>{tag.label}</Pill>)}
        <a className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-gold hover:underline" href={customerProfilePath(clientCode)} rel="noreferrer" target="_blank">
          {clientCode}<ExternalLink aria-hidden className="h-3 w-3" />
        </a>
      </div>
      {doNotContact ? <Notice tone="danger">They asked not to be contacted.</Notice> : doNotCall ? <Notice tone="danger">Do not call this client.</Notice> : null}

      <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Fact label="Last purchase">{lastPurchase ? <>{formatDate(lastPurchase)}<span className="block text-xs font-normal text-task-text-muted">{daysAgoLabel(lastPurchase)}</span></> : "None"}</Fact>
        <Fact label="Ticket size">{ticket ?? "—"}</Fact>
        <Fact label="Contacts">{count(page, "interaction_count").toLocaleString("en-IN")}<span className="block text-xs font-normal text-task-text-muted">{count(page, "successful_interaction_count")} reached</span></Fact>
        <Fact label="Next follow-up">
          {next ? <span className={cn(overdue && "text-danger")}>{formatDate(next.due_at)}</span> : "None"}
          {next ? <span className="block text-xs font-normal text-task-text-muted">{followUpLabel(next.kind)}{overdue ? " · overdue" : ""}</span> : null}
        </Fact>
        {salesperson ? <Fact label="Salesperson">{salesperson}</Fact> : null}
        {store ? <Fact label="Store">{store}</Fact> : null}
      </dl>

      <section aria-label="Latest contacts">
        <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-task-text-muted">Latest contacts</h3>
        {latest.length ? (
          <ol className="space-y-2">
            {latest.map((entry) => (
              <li className="rounded-lg bg-task-muted px-3 py-2" key={entry.interaction_id}>
                <p className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="font-semibold text-task-text">{channelLabel(entry.channel)}</span>
                  <a className="text-xs text-task-text-muted hover:underline" href={customerInteractionPath(entry.interaction_code)} rel="noreferrer" target="_blank" title={formatDate(entry.occurred_at)}>
                    {daysAgoLabel(entry.occurred_at) ?? formatDate(entry.occurred_at)}
                  </a>
                </p>
                <p className="text-task-text">{contactTitle(entry)}{entry.staff ? <span className="text-task-text-muted"> · {entry.staff}</span> : null}</p>
                {entry.notes ? <p className="mt-0.5 line-clamp-2 text-xs text-task-text-muted">{entry.notes}</p> : null}
                {entry.products.length ? <p className="mt-0.5 text-xs text-task-text-muted">Looked at {entry.products.map((item) => item.category ?? item.interest).filter(Boolean).slice(0, 3).join(", ")}</p> : null}
              </li>
            ))}
          </ol>
        ) : <p className="text-task-text-muted">No earlier contacts.</p>}
      </section>

      {looked.length ? (
        <section aria-label="Has looked at">
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-task-text-muted">Has looked at</h3>
          <p className="text-task-text">{looked.map(titleCase).join(", ")}</p>
        </section>
      ) : null}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-task-text-muted">{label}</dt>
      <dd className="font-semibold text-task-text">{children}</dd>
    </div>
  );
}
