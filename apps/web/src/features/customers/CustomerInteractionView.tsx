import { PageTitle } from "@/components/shell/sectionChrome";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Notice } from "@/components/ui";
import { errorMessage, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { clientPageLabel, callDurationLabel, callPartsLabel, customerProfilePath, formatPhone } from "@jewelos/core";
import { loadCustomerInteractionPage, type CustomerInteractionPage } from "./api";
import { BackButton, Disclosure, ErrorPanel, KeyFact, Panel, SkeletonRows } from "./crmUi";
import { appointmentLabel, channelLabel, followUpLabel, formatDate, formatDateTime, RESULT_LABEL, RESULT_TONE } from "./format";
import { InfoRow } from "./parts";
import { PlainNote } from "./PlainNote";

const Section = ({ title, count, children }: { title: string; count?: number; children: ReactNode }) => <Panel count={count} title={title}>{children}</Panel>;
const Fact = ({ label, children }: { label: string; children: ReactNode }) => <InfoRow label={label}>{children}</InfoRow>;
function CodeLink({ code, onOpen, label }: { code: string; onOpen: (code: string) => void; label?: string }) {
  return <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={() => onOpen(code)} type="button">{label ?? code}</button>;
}

const DIRECTION_LABEL: Record<string, string> = { inbound: "Customer contacted us", outbound: "We contacted the customer", in_person: "In person", not_recorded: "Not recorded in the sheet" };

/**
 * One interaction on a full page (/crm/master/i/MKI-...): what happened, when,
 * who handled it and how it ended first; what it led to; then the sheet row
 * it came from, column by column. Back returns to where it was opened, or to
 * its customer when it was opened directly.
 */
export function CustomerInteractionView({ interactionCode, onBack, backLabel, onOpenClient, onOpenInteraction }: {
  interactionCode: string; onBack: (fallback?: string) => void; backLabel?: string | undefined; onOpenClient: (code: string) => void; onOpenInteraction: (code: string) => void;
}) {
  const [data, setData] = useState<CustomerInteractionPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [showEmpty, setShowEmpty] = useState(false);

  useEffect(() => {
    let current = true;
    setData(null); setError(null);
    loadCustomerInteractionPage(interactionCode).then((value) => { if (current) setData(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [interactionCode, attempt]);

  // Opened directly (no CRM page before it): Back goes to the interaction's customer once known.
  const fallbackCode = data?.client.client_code ?? null;
  const back = <BackButton historyBack={false} label={`Back to ${backLabel ?? fallbackCode ?? clientPageLabel("list")}`} onClick={() => onBack(fallbackCode ? customerProfilePath(fallbackCode) : undefined)} />;
  if (error) return <section className="w-full">{back}<div className="mt-2"><ErrorPanel message={error} onRetry={() => setAttempt((value) => value + 1)} /></div></section>;
  if (!data) return <section className="w-full">{back}<div className="mt-2"><SkeletonRows label="Loading interaction" rows={6} /></div></section>;

  const item = data.interaction;
  const columns = data.sheet_row?.columns ?? [];
  const filled = columns.filter((column) => column.value !== null && column.value !== "");
  const shown = showEmpty ? columns : filled;
  const facts: [string, string | null][] = [
    ["Date and time", formatDateTime(item.occurred_at)],
    ["How", channelLabel(item.channel)],
    ["Direction", DIRECTION_LABEL[item.direction] ?? titleCase(item.direction)],
    ["Purpose", titleCase(item.purpose)],
    ["Status", item.outcome],
    ["Reason not reached", item.non_contact_reason],
    ["Spoken to by", item.staff],
    ["Attended by", item.attended_by],
    ["Assigned by", item.assigned_by],
    ["Branch", item.branch],
    ["Who we spoke to", item.contact_role],
    ["Old or new customer", item.customer_type_stated],
    ["Process", item.process_name],
    ["Stage", item.fms_stage],
  ];
  const callFacts: [string, string | null][] = [
    ["Call", callPartsLabel(item)],
    ["Call started", item.call?.started_at ? formatDateTime(item.call.started_at) : null],
    ["Call length", callDurationLabel(item.call?.duration_seconds)],
    ["Call type", item.call?.type ?? null],
    ["Call tag", item.call?.tag ?? null],
    ["Call status", item.call?.status ?? null],
    ["Caller", item.call?.caller ?? null],
  ];
  const provenance: [string, string | null][] = [
    ["Source", item.source_label ?? titleCase(item.source)],
    ["In sheets", item.sheets && item.sheets.length ? item.sheets.join(", ") : null],
    ["Recorded", formatDateTime(item.created_at)],
    ["Last changed", item.updated_at !== item.created_at ? formatDateTime(item.updated_at) : null],
  ];
  const hasCall = callFacts.some(([, value]) => value);
  const led = data.follow_ups_created.length + data.appointments_created.length + data.follow_ups_closed.length + data.appointments_completed.length;

  return (
    <section className="w-full">
      {back}
      <header className="mb-4">
        <div className="flex flex-wrap items-start justify-between gap-3 py-2">
          <div className="min-w-0">
            <PageTitle>
              {channelLabel(item.channel)} with {data.client.name ?? "Unnamed customer"}
            </PageTitle>
            <p className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-task-text-muted">
              <span className="font-semibold text-task-text">{item.interaction_code}</span>
              <span>{formatDateTime(item.occurred_at)}</span>
              {data.client.phone ? <span className="tabular-nums">{formatPhone(data.client.phone)}</span> : null}
              {data.client.city ? <span>{data.client.city}</span> : null}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("rounded-md border px-2 py-1 text-xs font-semibold", RESULT_TONE[item.result])}>{RESULT_LABEL[item.result]}</span>
            <Button className="min-h-9" onClick={() => onOpenClient(data.client.client_code)} variant="secondary">Open customer</Button>
          </div>
        </div>
        <dl className="grid grid-cols-2 border-t border-task-border sm:grid-cols-4">
          <KeyFact label="Outcome" value={item.outcome ?? (item.successful ? "Reached" : "Not reached")} hint={item.non_contact_reason ?? undefined} />
          <KeyFact label="Handled by" value={item.staff ?? "Not recorded"} hint={item.attended_by ? `Attended by ${item.attended_by}` : undefined} />
          <KeyFact label="Branch" value={item.branch ?? "Not recorded"} />
          <KeyFact label="Led to" value={led ? `${led} item${led === 1 ? "" : "s"}` : "Nothing"} />
        </dl>
        {item.archived ? <div className="border-t border-task-border p-3"><Notice>This interaction is archived{item.archive_reason ? ` (${titleCase(item.archive_reason)})` : ""}. It is not counted.</Notice></div> : null}
      </header>

      <div className="grid grid-cols-1 items-start gap-x-10 gap-y-6 lg:grid-cols-2">
        <div className="space-y-3">
          <Section title="What happened">
            <dl>{facts.filter(([, value]) => value).map(([label, value]) => <Fact key={label} label={label}>{value}</Fact>)}</dl>
          </Section>
          <Section title="Remark">
            {item.notes ? <PlainNote className="py-2 text-sm text-task-text" text={item.notes} /> : <p className="py-2 text-sm text-task-text-muted">No remark was written.</p>}
          </Section>
          <Section count={led} title="What it led to">
            {led === 0 ? <p className="py-2 text-sm text-task-text-muted">Nothing was scheduled or closed by this interaction.</p> : (
              <ul className="space-y-1.5 py-2 text-[13px] text-task-text">
                {data.follow_ups_created.map((followUp) => (
                  <li key={followUp.code}>Created: {followUpLabel(followUp.kind)}, due {formatDate(followUp.due_at)} ({titleCase(followUp.status)}){followUp.assigned_to ? `, for ${followUp.assigned_to}` : ""}{followUp.reason ? `. ${followUp.reason}` : ""}
                    {followUp.closed_by_interaction_code ? <> · Closed by <CodeLink code={followUp.closed_by_interaction_code} onOpen={onOpenInteraction} /></> : null}</li>
                ))}
                {data.appointments_created.map((appointment) => <li key={appointment.code}>Booked: {appointmentLabel(appointment.type)}, {formatDateTime(appointment.scheduled_at)} ({titleCase(appointment.status)}){appointment.branch ? `, ${appointment.branch}` : ""}</li>)}
                {data.follow_ups_closed.map((followUp) => (
                  <li key={followUp.code}>Closed: {followUpLabel(followUp.kind)} that was due {formatDate(followUp.due_at)}
                    {followUp.origin_interaction_code ? <> · From <CodeLink code={followUp.origin_interaction_code} onOpen={onOpenInteraction} /></> : null}</li>
                ))}
                {data.appointments_completed.map((appointment) => <li key={appointment.code}>Completed: {appointmentLabel(appointment.type)} of {formatDateTime(appointment.scheduled_at)}</li>)}
              </ul>
            )}
          </Section>
          {data.products.length ? (
            <Section count={data.products.length} title="Products">
              <ul className="space-y-1 py-2 text-[13px] text-task-text">{data.products.map((product, index) => <li key={index}>{[product.code, product.category].filter(Boolean).join(" · ")} <span className="text-task-text-muted">({titleCase(product.interest)})</span></li>)}</ul>
            </Section>
          ) : null}
          {data.answers.length ? (
            <Section count={data.answers.length} title="Details learned in this interaction">
              <dl>{data.answers.map((answer, index) => <Fact key={`${answer.label}:${index}`} label={answer.label}>{answer.value}</Fact>)}</dl>
            </Section>
          ) : null}
          {hasCall ? (
            <Section title="Call details">
              <dl>{callFacts.filter(([, value]) => value).map(([label, value]) => <Fact key={label} label={label}>{value}</Fact>)}</dl>
            </Section>
          ) : null}
        </div>

        <div className="space-y-3">
          <Section title="Where this comes from">
            <dl>{provenance.filter(([, value]) => value).map(([label, value]) => <Fact key={label} label={label}>{value}</Fact>)}</dl>
          </Section>
          <Section count={filled.length} title="Sheet row">
            {data.sheet_row === null ? <p className="py-2 text-sm text-task-text-muted">This interaction did not come from a sheet.</p> : (
              <>
                <p className="pt-2 text-[13px] text-task-text-muted">
                  {data.sheet_row.label ?? titleCase(data.sheet_row.source)}{data.sheet_row.sheet_row ? `, row ${data.sheet_row.sheet_row}` : ""} · {titleCase(data.sheet_row.status)} · First read {formatDateTime(data.sheet_row.first_seen_at)}
                </p>
                {data.other_sheet_rows && data.other_sheet_rows.length ? (
                  <p className="text-[13px] text-task-text-muted">
                    Same call also in: {data.other_sheet_rows.map((row) => `${row.label}${row.sheet_row ? `, row ${row.sheet_row}` : ""}`).join("; ")}
                  </p>
                ) : null}
                <Disclosure count={shown.length} defaultOpen title="Original columns">
                  <dl className="divide-y divide-task-border/70">
                    {shown.map((column) => (
                      <div className="grid grid-cols-1 gap-x-4 py-1.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" key={column.header}>
                        <dt className="text-[13px] text-task-text-muted">{column.header}{column.in_sheet ? "" : " (no longer in the sheet)"}</dt>
                        <dd className="whitespace-pre-wrap break-words text-sm font-medium text-task-text">{column.value === null || column.value === "" ? <span className="text-task-text-muted">Empty</span> : column.value}</dd>
                      </div>
                    ))}
                  </dl>
                  {columns.length > filled.length ? (
                    <Button className="my-2 min-h-9" onClick={() => setShowEmpty((value) => !value)} variant="secondary">
                      {showEmpty ? "Hide empty columns" : `Show ${columns.length - filled.length} empty columns`}
                    </Button>
                  ) : null}
                </Disclosure>
              </>
            )}
          </Section>
        </div>
      </div>
    </section>
  );
}
