import { useMemo, useState } from "react";
import { CALL_PHONE_ISSUES, CALL_PHONE_PLACES, CALL_PHONE_STEP_LABELS, callPhoneLabel, callPhoneWorks, type CallTeamPhone } from "@jewelos/core";
import { loadCallTeamPhones } from "@jewelos/data/customers/calling";
import { CheckCircle2, Monitor, PhoneOff, Search, Smartphone, type IconType } from "@/components/icons";
import { Chip } from "@/components/kit";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorPanel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";
import { Filter, ListHeading } from "./CallWorkViews";

const GROUPS = [
  ["all", "Everyone", () => true],
  ["working", "Calls coming in", callPhoneWorks],
  ["app", "App, no calls", (phone) => phone.place === "app" && !callPhoneWorks(phone)],
  ["web", "Browser only", (phone) => phone.place === "phone_browser" || phone.place === "computer"],
  ["not", "App not opened", (phone) => phone.place === "unknown" || phone.place === "none"],
] as const satisfies readonly (readonly [string, string, (phone: CallTeamPhone) => boolean])[];
type Group = (typeof GROUPS)[number][0];
const PLACE_ICON: Readonly<Record<CallTeamPhone["place"], IconType>> = { app: Smartphone, phone_browser: Smartphone, computer: Monitor, unknown: PhoneOff, none: PhoneOff };

/** Team > Phones (migrations 0633, 0651): every employee, where they use JewelOS, and whose phone sends its calls or why not. */
export function CallPhones() {
  const read = useServerRead(loadCallTeamPhones, []);
  const phones = read.data;
  const [group, setGroup] = useState<Group>("all");
  const [department, setDepartment] = useState("");
  const [query, setQuery] = useState("");
  const departments = useMemo(() => [...new Set((phones ?? []).flatMap((phone) => phone.department ? [phone.department] : []))].sort((a, b) => a.localeCompare(b)), [phones]);
  if (!phones) return read.error ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /> : <SkeletonRows label="Loading phones" rows={3} />;
  const needle = query.trim().toLowerCase();
  const inView = phones.filter((phone) => (!department || phone.department === department) && (!needle || phone.name.toLowerCase().includes(needle)));
  const rows = inView.filter(GROUPS.find(([id]) => id === group)?.[2] ?? (() => true));
  const noRight = inView.filter((phone) => phone.status === "no_right").length;
  return (
    <section data-testid="calls-phones">
      <ListHeading count={phones.length}>Phones</ListHeading>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented label="Phones shown" onChange={setGroup} options={GROUPS.map(([value, label, test]) => ({ value, label, count: inView.filter(test).length }))} value={group} />
        {departments.length > 1 ? <Filter label="Department" onChange={setDepartment} options={[{ value: "", label: "All departments" }, ...departments.map((name) => ({ value: name, label: name }))]} value={department} /> : null}
        <label className="relative min-w-0 flex-1 basis-48 sm:max-w-xs"><Search aria-hidden className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label="Find a person" className="field rounded-full pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Find a person" type="search" value={query} /></label>
      </div>
      {noRight ? <p className="mb-3 text-sm text-task-text-muted">{noRight} {noRight === 1 ? "person is" : "people are"} not set up for calls, so their phone cannot send any.</p> : null}
      {!rows.length ? <EmptyState title="Nobody here" /> : (
        <ul aria-label="Phones" className="ds-card grid px-4 py-1 lg:grid-cols-2 lg:gap-x-8">
          {rows.map((phone) => <PhoneRow key={phone.id} phone={phone} />)}
        </ul>
      )}
    </section>
  );
}

function PhoneRow({ phone }: { phone: CallTeamPhone }) {
  const works = callPhoneWorks(phone);
  const Icon = works ? CheckCircle2 : PLACE_ICON[phone.place];
  const says = phone.place === "none" || phone.issue ? null : callPhoneLabel(phone);
  const missing = !works && phone.status !== "not_allowed" && phone.status !== "old_app" && phone.status !== "no_office_sim" ? phone.missing.map((step) => CALL_PHONE_STEP_LABELS[step]).join(", ") : "";
  const last = [phone.last_call_at ? `Last call ${formatDateTime(phone.last_call_at)}` : null, phone.seen_at ? `Last seen ${formatDateTime(phone.seen_at)}` : null, phone.place === "none" ? null : phone.alerts ? "Alerts on" : "Alerts off"].filter(Boolean).join(" · ");
  return (
    <li className="flex items-start gap-3 border-t border-task-border/70 py-3 first:border-t-0 lg:[&:nth-child(2)]:border-t-0">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", works && phone.status === "ready" ? "bg-tint-green text-tint-green-ink" : works ? "bg-tint-amber text-tint-amber-ink" : phone.place === "none" || phone.place === "unknown" ? "bg-tint-rose text-tint-rose-ink" : "bg-tint-slate text-tint-slate-ink")}><Icon aria-hidden size={18} weight="fill" /></span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="min-w-0 break-words text-[15px] font-bold leading-5 text-task-text">{phone.name}{phone.department ? <span className="font-normal text-task-text-muted"> · {phone.department}</span> : null}</span>
          <Chip tone={phone.place === "app" ? "green" : phone.place === "none" || phone.place === "unknown" ? "rose" : "slate"}>{CALL_PHONE_PLACES[phone.place]}</Chip></span>
        {says ? <span className="block break-words text-sm text-task-text">{says}</span> : null}
        {phone.issue ? <span className="block break-words text-sm font-semibold text-danger">{CALL_PHONE_ISSUES[phone.issue].join(". ")}</span> : null}
        {works && phone.battery === false ? <span className="block text-sm text-task-text-muted">The phone limits JewelOS in the background, so calls can come late</span> : null}
        {missing ? <span className="block break-words text-sm text-task-text-muted">Not allowed on the phone: {missing}</span> : null}
        {works && phone.checked_at && phone.calls_on_phone !== null ? <span className="block text-xs text-task-text-muted">{phone.missing_calls ? `${phone.missing_calls} of the phone's last ${phone.calls_on_phone} calls are missing` : `All ${phone.calls_on_phone} calls of the last 3 days are here`} · checked {formatDateTime(phone.checked_at)}</span> : null}
        {last ? <span className="block text-xs text-task-text-muted">{last}</span> : null}
      </span>
    </li>
  );
}
