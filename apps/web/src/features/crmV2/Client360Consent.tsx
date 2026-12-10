import { useMemo, useState, type FormEvent } from "react";
import { Check, History, Minus, ShieldCheck, X } from "lucide-react";
import {
  MARKETING_CONSENT_CHANNELS, MARKETING_CONSENT_CHANNEL_LABELS, MARKETING_CONSENT_METHODS, MARKETING_CONSENT_METHOD_LABELS,
  MARKETING_CONSENT_PURPOSES, MARKETING_CONSENT_PURPOSE_LABELS, MARKETING_CONSENT_PURPOSE_SHORT_LABELS, MARKETING_CONSENT_STATUS_LABELS,
  describeConsentDecision, marketingConsentProblem,
  type MarketingConsentChannel, type MarketingConsentDecision, type MarketingConsentMethod, type MarketingConsentPurpose,
} from "@jewelos/core";
import {
  isCrmV2Merged, loadCrmV2Consent, recordCrmV2Consent,
  type CrmV2Consent, type CrmV2ConsentHistoryRow, type CrmV2ConsentStatusRow,
} from "@jewelos/data/customers/crmV2";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Drawer, ErrorPanel } from "@/features/customers/crmUi";
import { formatDate, formatDateTime } from "@/features/customers/format";
import { indiaToday, useServerRead } from "@/features/crm/CrmShared";
import { indiaInstant } from "./Client360Actions";

const STATUS_ICON = { opted_in: Check, opted_out: X, not_asked: Minus } as const;
const STATUS_TONE = { opted_in: "text-success", opted_out: "text-danger", not_asked: "text-task-text-muted" } as const;

function toggle<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((value) => value !== item) : [...list, item];
}

/**
 * Marketing consent on Client 360 (migration 0534): for each channel and kind
 * of message, Agreed, Opted out or Not asked. Not asked is never a yes, and a
 * customer on the do not contact list is never allowed.
 */
export function ConsentCard({ clientCode, round, onRecord, onHistory }: { clientCode: string; round: number; onRecord: () => void; onHistory: () => void }) {
  const read = useServerRead(() => loadCrmV2Consent(clientCode), [clientCode, round]);
  const data = read.data && !isCrmV2Merged(read.data) ? read.data : null;
  return (
    <section aria-labelledby="crm-v2-consent" className="rounded-xl border border-task-border bg-task-bg p-3" data-testid="crm-v2-consent">
      <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-task-text-muted" id="crm-v2-consent">
        <ShieldCheck aria-hidden className="h-3.5 w-3.5" />Marketing consent
      </h2>
      {read.error && !read.data ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /> : null}
      {!data && !read.error ? <p className="text-sm text-task-text-muted">Loading…</p> : null}
      {data ? (
        <>
          {data.do_not_contact ? (
            <p className="mb-2 rounded-lg border border-danger/40 bg-danger/10 px-2 py-1.5 text-xs font-semibold text-danger" role="note">
              On the do not contact list: no marketing on any channel, whatever is recorded.
            </p>
          ) : null}
          <ConsentTable statuses={data.statuses} />
          <p className="mt-2 text-xs text-task-text-muted">
            <span className="whitespace-nowrap"><Check aria-hidden className="inline h-3 w-3 text-success" /> Agreed</span>{" · "}
            <span className="whitespace-nowrap"><X aria-hidden className="inline h-3 w-3 text-danger" /> Opted out</span>{" · "}
            <span className="whitespace-nowrap"><Minus aria-hidden className="inline h-3 w-3" /> Not asked</span>
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button className="min-h-9 px-2 text-xs" onClick={onRecord} type="button" variant="secondary">Record consent</Button>
            {data.history_total ? (
              <Button className="min-h-9 px-2 text-xs" onClick={onHistory} type="button" variant="ghost">
                <History aria-hidden className="h-3.5 w-3.5" />History ({data.history_total})
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

function ConsentTable({ statuses }: { statuses: readonly CrmV2ConsentStatusRow[] }) {
  const cell = (channel: MarketingConsentChannel, purpose: MarketingConsentPurpose) =>
    statuses.find((row) => row.channel === channel && row.purpose === purpose);
  return (
    <table className="w-full table-fixed text-sm">
      <caption className="sr-only">Marketing consent by channel and kind of message</caption>
      <thead>
        <tr>
          <th className="w-[38%] pb-1 text-left text-xs font-normal text-task-text-muted" scope="col"><span className="sr-only">Channel</span></th>
          {MARKETING_CONSENT_PURPOSES.map((purpose) => (
            <th className="pb-1 text-center text-xs font-semibold text-task-text-muted" key={purpose} scope="col" title={MARKETING_CONSENT_PURPOSE_LABELS[purpose]}>
              {MARKETING_CONSENT_PURPOSE_SHORT_LABELS[purpose]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {MARKETING_CONSENT_CHANNELS.map((channel) => (
          <tr className="border-t border-task-border" key={channel}>
            <th className="truncate py-1 text-left font-medium text-task-text" scope="row">{MARKETING_CONSENT_CHANNEL_LABELS[channel]}</th>
            {MARKETING_CONSENT_PURPOSES.map((purpose) => {
              const row = cell(channel, purpose);
              const status = row?.status ?? "not_asked";
              const Icon = STATUS_ICON[status];
              const label = MARKETING_CONSENT_STATUS_LABELS[status];
              const detail = row?.since ? `${label} on ${formatDate(row.since)}${row.method ? ` (${MARKETING_CONSENT_METHOD_LABELS[row.method]})` : ""}` : label;
              return (
                <td className="py-1 text-center" key={purpose} title={detail}>
                  <Icon aria-hidden className={cn("mx-auto h-4 w-4", STATUS_TONE[status])} />
                  <span className="sr-only">{`${MARKETING_CONSENT_CHANNEL_LABELS[channel]} ${MARKETING_CONSENT_PURPOSE_SHORT_LABELS[purpose]}: ${detail}`}</span>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Record consent: what the customer said, for which channels and kinds of message, how and when. */
export function ConsentDrawer({ clientCode, clientName, onClose, onDone }: { clientCode: string; clientName: string; onClose: () => void; onDone: () => void }) {
  const today = useMemo(() => indiaToday(), []);
  const [status, setStatus] = useState<MarketingConsentDecision | null>(null);
  const [channels, setChannels] = useState<MarketingConsentChannel[]>([]);
  const [purposes, setPurposes] = useState<MarketingConsentPurpose[]>([]);
  const [method, setMethod] = useState<MarketingConsentMethod | null>(null);
  const [day, setDay] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = marketingConsentProblem({ channels, purposes, status, method, day, note }, today);
    if (problem || !status || !method) { setError(problem); return; }
    setBusy(true); setError(null);
    try {
      await recordCrmV2Consent({
        clientCode, channels, purposes, status, method,
        // Today means now; an earlier day is recorded at noon India time on that day.
        effectiveAt: day === today ? null : indiaInstant(day, "12:00"),
        note: note.trim() || null,
      });
      onDone();
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer description={clientName} onClose={onClose} title="Record consent">
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <p className="text-sm text-task-text-muted">Record only what the customer told us. Consent is never assumed from a visit or a purchase.</p>
        <fieldset>
          <legend className="label">The customer</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {(["opted_in", "opted_out"] as const).map((value) => (
              <label className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-semibold",
                status === value ? "border-gold bg-gold/10 text-task-text" : "border-task-border text-task-text")} key={value}>
                <input checked={status === value} className="h-4 w-4" data-autofocus={value === "opted_in" ? true : undefined} name="consent-status"
                  onChange={() => setStatus(value)} type="radio" value={value} />
                {value === "opted_in" ? "Agreed" : "Opted out"}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="label">Channels</legend>
          <div className="mt-1 grid grid-cols-2 gap-x-3">
            {MARKETING_CONSENT_CHANNELS.map((channel) => (
              <label className="flex min-h-11 items-center gap-2 text-sm text-task-text" key={channel}>
                <input checked={channels.includes(channel)} className="h-4 w-4" onChange={() => setChannels((list) => toggle(list, channel))} type="checkbox" />
                {MARKETING_CONSENT_CHANNEL_LABELS[channel]}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="label">Kinds of message</legend>
          <div className="mt-1">
            {MARKETING_CONSENT_PURPOSES.map((purpose) => (
              <label className="flex min-h-11 items-center gap-2 text-sm text-task-text" key={purpose}>
                <input checked={purposes.includes(purpose)} className="h-4 w-4" onChange={() => setPurposes((list) => toggle(list, purpose))} type="checkbox" />
                {MARKETING_CONSENT_PURPOSE_LABELS[purpose]}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block"><span className="label">How the customer told us</span>
          <select className="field" onChange={(event) => setMethod((event.target.value || null) as MarketingConsentMethod | null)} value={method ?? ""}>
            <option value="">Choose…</option>
            {MARKETING_CONSENT_METHODS.map((item) => <option key={item} value={item}>{MARKETING_CONSENT_METHOD_LABELS[item]}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">Date they told us</span>
          <input className="field" max={today} onChange={(event) => setDay(event.target.value)} type="date" value={day} />
        </label>
        <label className="block"><span className="label">{method === "other" ? "Note (say how)" : "Note (optional)"}</span>
          <textarea className="field min-h-20" maxLength={500} onChange={(event) => setNote(event.target.value)} placeholder="Asked to stop offers on WhatsApp" value={note} />
        </label>
        {error ? <ErrorPanel message={error} /> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} type="button" variant="ghost">Cancel</Button>
          <Button disabled={busy} type="submit">{busy ? "Saving…" : "Save consent"}</Button>
        </div>
      </form>
    </Drawer>
  );
}

/** Every decision, newest first, each saved decision shown once. */
export function groupConsentHistory(history: readonly CrmV2ConsentHistoryRow[]): readonly (CrmV2ConsentHistoryRow & { channels: MarketingConsentChannel[]; purposes: MarketingConsentPurpose[] })[] {
  const groups = new Map<string, CrmV2ConsentHistoryRow & { channels: MarketingConsentChannel[]; purposes: MarketingConsentPurpose[] }>();
  for (const row of history) {
    const group = groups.get(row.batch_id);
    if (!group) { groups.set(row.batch_id, { ...row, channels: [row.channel], purposes: [row.purpose] }); continue; }
    if (!group.channels.includes(row.channel)) group.channels.push(row.channel);
    if (!group.purposes.includes(row.purpose)) group.purposes.push(row.purpose);
  }
  return [...groups.values()];
}

export function ConsentHistoryDrawer({ clientCode, clientName, onClose }: { clientCode: string; clientName: string; onClose: () => void }) {
  const read = useServerRead(() => loadCrmV2Consent(clientCode), [clientCode]);
  const data: CrmV2Consent | null = read.data && !isCrmV2Merged(read.data) ? read.data : null;
  const groups = data ? groupConsentHistory(data.history) : [];
  return (
    <Drawer description={clientName} onClose={onClose} title="Consent history">
      {read.error && !read.data ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /> : null}
      {!data && !read.error ? <p className="text-sm text-task-text-muted">Loading…</p> : null}
      {data && !groups.length ? <p className="text-sm text-task-text-muted">Nothing recorded yet.</p> : null}
      <ol className="space-y-3" data-testid="crm-v2-consent-history">
        {groups.map((group) => (
          <li className="rounded-lg border border-task-border p-2.5 text-sm" key={group.batch_id}>
            <p className={cn("font-semibold", group.status === "opted_out" ? "text-danger" : "text-task-text")}>
              {describeConsentDecision(group.status, group.channels, group.purposes)}
            </p>
            <p className="text-xs text-task-text-muted">
              {[MARKETING_CONSENT_METHOD_LABELS[group.method], formatDate(group.effective_at)].join(" · ")}
            </p>
            <p className="text-xs text-task-text-muted">
              Recorded {[group.recorded_by ? `by ${group.recorded_by}` : null, group.branch, formatDateTime(group.recorded_at)].filter(Boolean).join(" · ")}
            </p>
            {group.note ? <p className="mt-1 whitespace-pre-wrap break-words text-task-text">{group.note}</p> : null}
          </li>
        ))}
      </ol>
      {data && data.history_total > data.history.length ? (
        <p className="mt-3 text-xs text-task-text-muted">Showing the latest {data.history.length} of {data.history_total} records.</p>
      ) : null}
    </Drawer>
  );
}
