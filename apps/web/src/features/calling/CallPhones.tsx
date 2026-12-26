import { useState } from "react";
import { callPhoneLabel, callPhoneWorks, type CallTeamPhone } from "@jewelos/core";
import { loadCallTeamPhones } from "@jewelos/data/customers/calling";
import { CheckCircle2, PhoneOff } from "@/components/icons";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorPanel, Segmented, SkeletonRows } from "@/features/customers/crmUi";
import { formatDateTime } from "@/features/customers/format";
import { useServerRead } from "@/features/crm/CrmShared";
import { ListHeading } from "./CallWorkViews";

/** Team > Phones (migration 0633): whose phone sends its calls to JewelOS, whose does not and why. */
export function CallPhones() {
  const read = useServerRead(loadCallTeamPhones, []);
  const phones = read.data;
  const [chosen, setChosen] = useState<"on" | "off" | null>(null);
  if (!phones) return read.error ? <ErrorPanel message={read.error} onRetry={read.reload} retrying={read.loading} /> : <SkeletonRows label="Loading phones" rows={3} />;
  const on = phones.filter(callPhoneWorks);
  const off = phones.filter((phone) => !callPhoneWorks(phone));
  const shown = chosen ?? (off.length ? "off" : "on");
  const rows = shown === "on" ? on : off;
  return (
    <section data-testid="calls-phones">
      <ListHeading action={<Segmented label="Phones shown" onChange={setChosen} options={[{ value: "on", label: "Working", count: on.length }, { value: "off", label: "Not working", count: off.length }]} value={shown} />}>Phones</ListHeading>
      {!rows.length ? <EmptyState title={shown === "on" ? "No phone is sending its calls yet" : "Every phone is sending its calls"} /> : (
        <ul aria-label={shown === "on" ? "Phones working" : "Phones not working"} className="ds-card grid px-4 py-1 lg:grid-cols-2 lg:gap-x-8">
          {rows.map((phone) => <PhoneRow key={phone.id} phone={phone} />)}
        </ul>
      )}
    </section>
  );
}

function PhoneRow({ phone }: { phone: CallTeamPhone }) {
  const works = callPhoneWorks(phone);
  const Icon = works ? CheckCircle2 : PhoneOff;
  const last = phone.last_call_at ? `Last call ${formatDateTime(phone.last_call_at)}` : phone.seen_at ? `App opened ${formatDateTime(phone.seen_at)}` : null;
  return (
    <li className="flex items-start gap-3 border-t border-task-border/70 py-3 first:border-t-0 lg:[&:nth-child(2)]:border-t-0">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", phone.status === "ready" ? "bg-tint-green text-tint-green-ink" : works ? "bg-tint-amber text-tint-amber-ink" : "bg-tint-rose text-tint-rose-ink")}><Icon aria-hidden size={18} weight="fill" /></span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] font-bold leading-5 text-task-text">{phone.name}{phone.department ? <span className="font-normal text-task-text-muted"> · {phone.department}</span> : null}</span>
        <span className="block break-words text-sm text-task-text">{callPhoneLabel(phone)}</span>
        {last ? <span className="block text-xs text-task-text-muted">{last}</span> : null}
      </span>
    </li>
  );
}
