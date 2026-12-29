import { useState, type ReactNode } from "react";
import { CalendarPlus, ClipboardList, MessageSquarePlus, Phone, WhatsApp } from "@/components/icons";
import { crmStoreOfClient, crmStoreWalkinPath, hasPermission, isMaskedPhone } from "@jewelos/core";
import type { CrmV2Client360 } from "@jewelos/data/customers/crmV2";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Avatar, Chip, RoundAction } from "@/components/kit";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { placeCall } from "@/features/calling/callSession";
import { formatDate } from "@/features/customers/format";
import { formatPhone } from "@/features/crm/CrmShared";
import { KeptOutTag } from "@/features/customers/KeptOutTag";

/** Who the client is and what can be done now: Client 360 and the panel beside Follow-ups. */
export function ClientHead({ data, navigate, onFollowUp, onRemark, title, below, meta, type }: {
  data: CrmV2Client360; navigate: (to: string) => void; onFollowUp: () => void; onRemark: () => void; title?: ReactNode; below?: ReactNode;
  /** What the record adds under the name (CRM V1). */
  meta?: ReactNode;
  /** Client or Lead as the record has it, with its place to correct it (CRM V1). */
  type?: Readonly<{ client: boolean; edit: ReactNode }> | undefined;
}) {
  const access = useOptionalAuth()?.access;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { client } = data;
  const code = client.client_code;
  const store = crmStoreOfClient(code);
  const primary = client.phones[0]?.phone ?? null;
  // Calls are made through the Calls section, on CRM V1 clients (migration 0591); without the permission the phone's dialler opens as before.
  const canLogCalls = hasPermission(access ?? null, "crm.make_calls") && hasPermission(access ?? null, "calls.view") && store === "v1" && !client.do_not_call && client.phones.length > 0;
  const canDial = primary !== null && !isMaskedPhone(primary) && !client.do_not_call;
  const call = async (channel: "phone" | "whatsapp") => {
    setBusy(true); setError(null);
    try { await placeCall({ clientCode: code, clientName: client.name, channel }); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  const bought = type ? type.client : client.segment === "buyer" || data.journey.counts.purchase > 0;
  return (
    <div className="text-center">
      <Avatar className="mx-auto ring-4 ring-task-bg" name={client.name ?? code} size={92} />
      <div className="mt-3">{title ?? <p className="break-words text-xl font-extrabold leading-7 tracking-[-0.02em] text-task-text">{client.name ?? "Name not given"}</p>}</div>
      <p className="mt-0.5 break-words text-[15px] tabular-nums text-task-text-muted">{primary ? <span className="whitespace-nowrap">{formatPhone(primary)}, </span> : null}<span className="whitespace-nowrap">{code}</span></p>
      <div className="mt-2 flex flex-wrap justify-center gap-1.5">
        <span className="relative inline-flex">{type?.edit}<Chip tone={bought ? "green" : "slate"}>{bought ? "Client" : "Lead"}</Chip></span>
        {data.next_follow_up?.kind === "hot" ? <Chip tone="rose">Hot</Chip> : null}
        {client.verify_status === "verified" ? <Chip tone="green">Verified</Chip> : null}
        {client.do_not_call ? <Chip tone="rose">Do not call</Chip> : null}
        {client.archived ? <Chip tone="amber">Archived</Chip> : null}
        {client.franchise ? <Chip>{client.franchise}</Chip> : null}
        <KeptOutTag className="min-h-7 px-3" code={code} />
      </div>
      {meta}
      {/* Five names need the room: beside a wide page they stand in two rows. */}
      <div className="mx-auto mt-4 grid max-w-md grid-cols-3 gap-x-1 gap-y-2 tracking-[-0.02em] min-[360px]:grid-cols-5 lg:grid-cols-3">
        {canLogCalls ? <RoundAction aria-label="Call" disabled={busy} icon={Phone} label="Call" onClick={() => void call("phone")} />
          : canDial ? <a className="flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-2xl py-1 text-[13px] font-semibold leading-[1.125rem] text-task-text" href={`tel:+${primary.replace(/\D/g, "")}`}><span aria-hidden className="grid size-[3.25rem] place-items-center rounded-full bg-tint-green text-tint-green-ink"><Phone size={24} weight="fill" /></span>Call</a> : null}
        {canLogCalls ? <RoundAction aria-label="WhatsApp call" disabled={busy} icon={WhatsApp} label="WhatsApp" onClick={() => void call("whatsapp")} /> : null}
        <RoundAction aria-label="Create follow-up" icon={CalendarPlus} label="Follow-up" onClick={onFollowUp} tone="gold" />
        <RoundAction aria-label="Add remark" icon={MessageSquarePlus} label="Remark" onClick={onRemark} tone="slate" />
        {hasPermission(access ?? null, "crm.walkin") ? <RoundAction aria-label="Add walk-in" icon={ClipboardList} label="Walk-in" onClick={() => navigate(crmStoreWalkinPath(store, primary && !isMaskedPhone(primary) ? primary.replace(/^91(?=\d{10}$)/, "") : code))} tone="rose" /> : null}
      </div>
      {error ? <p className="mt-2 text-sm text-danger" role="alert">{error}</p> : null}
      {below}
    </div>
  );
}

const dayIn = (at: string | number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
/** "2 days late", "Today, 5:00 pm", "Tomorrow", "28 Dec 2026". */
export function dueLabel(at: string, now = Date.now()): Readonly<{ text: string; late: boolean }> {
  const days = Math.round((Date.parse(dayIn(at)) - Date.parse(dayIn(now))) / 86_400_000);
  if (days < 0) return { text: `${-days} ${days === -1 ? "day" : "days"} late`, late: true };
  if (days === 0) return { text: `Today, ${new Date(at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}`, late: Date.parse(at) < now };
  return { text: days === 1 ? "Tomorrow" : formatDate(at), late: false };
}

/** The four things to know before talking to the client. */
export function ClientFacts({ data, className }: { data: CrmV2Client360; className?: string }) {
  const due = data.next_follow_up ? dueLabel(data.next_follow_up.due_at) : null;
  const wanted = data.categories.filter((item) => item.seen > 0).slice(0, 2).map((item) => item.category).join(", ");
  const count = data.journey.counts.purchase;
  const facts: readonly [string, string, (boolean | undefined)?][] = [
    ["Next follow-up", due?.text ?? "None", due?.late], ["Bought", count ? `${count} ${count === 1 ? "time" : "times"}` : "Not yet"],
    ["Looked at", wanted || "Not recorded"], ["Last purchase", data.journey.last_purchase_at ? formatDate(data.journey.last_purchase_at) : "None"],
  ];
  return <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-3.5", className)}>{facts.map(([label, value, late]) => <div className="min-w-0" key={label}><dt className="text-[13px] text-task-text-muted">{label}</dt><dd className={cn("break-words text-base font-bold leading-6", late ? "text-danger" : "text-task-text")}>{value}</dd></div>)}</dl>;
}
