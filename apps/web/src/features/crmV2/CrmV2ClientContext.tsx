import { ExternalLink, Sparkles } from "@/components/icons";
import { crmCustomerPath, daysAgoLabel } from "@jewelos/core";
import { isCrmV2Merged, loadCrmV2Client360 } from "@jewelos/data/customers/crmV2";
import { titleCase } from "@/lib/format";
import { formatDate } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";
import { KeptOutTag } from "@/features/customers/KeptOutTag";

/**
 * Beside a CRM V2 customer's walk-in form: their last visit, last purchase, next follow-up and contacts,
 * from CRM V2 in one read (crm_v2_client_360). Background only: the form never waits for it.
 */
export function CrmV2ClientContext({ clientCode }: { clientCode: string }) {
  const read = useServerRead(() => loadCrmV2Client360(clientCode), [clientCode]);
  if (read.error || (read.data && isCrmV2Merged(read.data))) return null;
  const data = read.data && !isCrmV2Merged(read.data) ? read.data : null;
  const when = (iso: string) => daysAgoLabel(iso) ?? formatDate(iso);
  const rows: [string, string | null][] = data ? [
    ["Last visit", data.recent_visit ? [when(data.recent_visit.occurred_at), data.recent_visit.branch, data.recent_visit.outcome].filter(Boolean).join(" · ") : null],
    ["Last purchase", data.latest_purchase ? [when(data.latest_purchase.occurred_at), data.latest_purchase.branch, data.latest_purchase.outcome].filter(Boolean).join(" · ") : null],
    ["Next follow-up", data.next_follow_up ? [formatDate(data.next_follow_up.due_at), titleCase(data.next_follow_up.kind), data.next_follow_up.reason].filter(Boolean).join(" · ") : null],
    ["Contacts", String(data.journey.total)],
    ["Interested in", data.categories.length ? data.categories.slice(0, 4).map((item) => item.category).join(", ") : null],
  ] : [];
  return (
    <aside aria-label="About this client" className="rounded-xl border border-task-border bg-task-bg px-4 py-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-task-text">
        <Sparkles aria-hidden className="h-4 w-4 text-gold" />About this client<KeptOutTag code={clientCode} />
        <a className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-task-text-muted hover:text-gold-secondary" href={crmCustomerPath(clientCode)} rel="noreferrer" target="_blank">
          Open 360<ExternalLink aria-hidden className="h-3.5 w-3.5" />
        </a>
      </p>
      {!data ? <p className="mt-1 text-xs text-task-text-muted">Loading their history…</p> : (
        <dl className="mt-2 grid gap-1.5 text-sm">
          {rows.map(([label, value]) => (
            <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2" key={label}>
              <dt className="text-task-text-muted">{label}</dt>
              <dd className="min-w-0 text-task-text">{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
      )}
    </aside>
  );
}
