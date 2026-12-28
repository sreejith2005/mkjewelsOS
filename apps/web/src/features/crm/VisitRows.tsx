import { useEffect, useState, type ReactNode } from "react";
import { crmCustomerPath, crmInteractionPath, crmStoreOfClient } from "@jewelos/core";
import { calmName, calmText } from "@jewelos/core/plainWords";
import { signedFormFileUrl } from "@jewelos/data/forms/api";
import { Image as ImageIcon } from "@/components/icons";
import { Avatar } from "@/components/kit";
import { Modal } from "@/components/ui";
import { VerificationBadge } from "@/features/customers/CustomerVerificationPanel";
import { EmptyState, Pill } from "@/features/customers/crmUi";
import { channelLabel, formatDate, formatDateTime } from "@/features/customers/format";
import { KeptOutTag } from "@/features/customers/KeptOutTag";
import { plainLine } from "@/features/customers/PlainNote";
import { useVerifyStatuses } from "@/features/customers/useVerifyStatuses";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadCrmVisitExtras, type CrmVisitExtras, type CrmVisitFile, type CrmVisitRow } from "./api";
import { AppLink, formatPhone } from "./CrmShared";

/** Remark, reason, people and photos of the visits on screen (migration 0659), read once. A screen works without them. */
export function useVisitExtras(codes: readonly (string | null | undefined)[], clientCode?: string): Readonly<Record<string, CrmVisitExtras>> {
  const key = [...new Set(codes.filter((code): code is string => Boolean(code)))].sort().join(",");
  const [extras, setExtras] = useState<Readonly<Record<string, CrmVisitExtras>>>({});
  useEffect(() => {
    if (!key) { setExtras({}); return; }
    let live = true;
    Promise.resolve(loadCrmVisitExtras(key.split(",").slice(0, 200), clientCode ? crmStoreOfClient(clientCode) : undefined)).then((value) => { if (live) setExtras(value ?? {}); }).catch(() => { if (live) setExtras({}); });
    return () => { live = false; };
  }, [key, clientCode]);
  return extras;
}

const fileLabel = (file: CrmVisitFile) => /^(upload|remark_photos)$/.test(file.field) ? "Photo" : calmText(titleCase(file.field.replace(/^engagement_|_proof$/g, "")).toUpperCase());

/** A private file by its short-lived link, asked for when it is shown. */
function useFileUrl(id: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let live = true; if (id) signedFormFileUrl(id).then((next) => { if (live) setUrl(next); }, () => undefined); return () => { live = false; }; }, [id]);
  return url;
}
function Thumb({ file, onOpen }: { file: CrmVisitFile; onOpen: () => void }) {
  const picture = file.mime?.startsWith("image/");
  const url = useFileUrl(picture ? file.id : undefined);
  return (
    <button aria-label={`Open ${fileLabel(file).toLowerCase()}`} className="grid size-14 place-items-center overflow-hidden rounded-xl border border-task-border bg-task-muted text-task-text-muted hover:border-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onOpen} type="button">
      {url ? <img alt="" className="size-full object-cover" src={url} /> : <ImageIcon aria-hidden className="size-5" />}
    </button>
  );
}
function BigFile({ file }: { file: CrmVisitFile }) {
  const url = useFileUrl(file.id);
  if (!url) return <p className="py-10 text-center text-sm text-task-text-muted">Loading</p>;
  return file.mime?.startsWith("video/") ? <video className="max-h-[75vh] w-full" controls src={url} /> : <img alt={fileLabel(file)} className="mx-auto max-h-[75vh] object-contain" src={url} />;
}

/** The pictures of a visit: small ones to press, and links for those kept in Google Drive. */
export function VisitPhotos({ files }: { files: readonly CrmVisitFile[] | undefined }) {
  const [open, setOpen] = useState<CrmVisitFile | null>(null);
  if (!files?.length) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {files.map((file, index) => file.id ? <Thumb file={file} key={file.id} onOpen={() => setOpen(file)} />
        : <a className="inline-flex min-h-8 items-center gap-1 rounded-full border border-task-border px-2.5 text-xs font-semibold text-task-text hover:border-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" href={file.url} key={index} rel="noopener noreferrer" target="_blank"><ImageIcon aria-hidden className="size-3.5" />{fileLabel(file)}</a>)}
      {open ? <Modal onClose={() => setOpen(null)} title={fileLabel(open)} tone="light" wide><BigFile file={open} /></Modal> : null}
    </span>
  );
}

const unknown = (value: string | null | undefined) => !value || value === "Not recorded";
const COLUMNS = "xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,1.8fr)_8.5rem]";
/** One fact of the row: under its column's title on a computer, with its own label on a phone. */
function Cell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div className={cn("min-w-0", className)}><span className="block text-xs text-task-text-muted xl:sr-only">{label}</span>{children}</div>;
}
const Person = ({ name }: { name: string | null | undefined }) => unknown(name) ? <span className="text-task-text-muted">Not recorded</span> : <span className="break-words text-task-text">{calmName(name!)}</span>;

/**
 * Visits with everything a CRM asks about them (owner 2026-12-28): client, phone and ID, date and kind of visit, store, CRM
 * person, salesperson, result with the reason and the remark, and the photos. Rows with columns on a computer, cards on a phone.
 */
export function VisitRows<Row extends CrmVisitRow>({ rows, navigate, extra, empty, statusLabel, result, store, need }: {
  rows: readonly Row[]; navigate: (to: string) => void; extra?: (row: Row) => ReactNode; empty: string;
  /** The visit status in plain words; as recorded without it. */
  statusLabel?: ((status: string) => string | null) | undefined;
  /** In place of the status. */
  result?: (row: Row) => ReactNode; store?: (row: Row) => ReactNode; /** What the client asked for, as the list knows it. */ need?: (row: Row) => string | null;
}) {
  const verified = useVerifyStatuses(rows.map((row) => row.client_code));
  const extras = useVisitExtras(rows.map((row) => row.interaction_code));
  if (!rows.length) return <EmptyState title={empty} />;
  return (
    <div>
      <div aria-hidden className={cn("hidden gap-4 border-b border-task-border pb-2 text-xs font-semibold text-task-text-muted xl:grid", COLUMNS)}>{["Client", "Visit", "Store", "CRM person", "Salesperson", "Result, reason and remark", "Photo"].map((title) => <span key={title}>{title}</span>)}</div>
      <ul className="divide-y divide-task-border">
        {rows.map((row) => {
          const more = (row.interaction_code ? extras[row.interaction_code] : undefined) ?? {};
          const phone = row.phone ?? more.phone;
          const reason = ("reasons" in row && typeof row.reasons === "string" ? row.reasons : null) ?? more.reason;
          const wanted = need?.(row);
          return (
            <li className={cn("grid grid-cols-2 gap-x-4 gap-y-2.5 py-3.5 text-sm sm:grid-cols-4 xl:items-start", COLUMNS)} key={`${row.interaction_code}-${row.client_code}`}>
              <div className="col-span-full flex min-w-0 items-start gap-3 xl:col-span-1"><Avatar name={row.client_name || row.client_code} size={42} /><div className="min-w-0">
                <AppLink className="break-words text-[15px] font-bold" href={crmCustomerPath(row.client_code)} navigate={navigate}>{row.client_name || row.client_code}</AppLink>
                <VerificationBadge className="ml-1.5 h-5 align-middle" status={verified[row.client_code]} /><KeptOutTag className="ml-1.5 align-middle" code={row.client_code} />
                {phone ? <span className="block font-semibold tabular-nums text-task-text">{formatPhone(phone)}</span> : null}
                <span className="block text-xs tabular-nums text-task-text-muted">{row.client_code}</span></div>
              </div>
              <Cell label="Visit">
                {row.interaction_code ? <><AppLink href={crmInteractionPath(row.interaction_code, row.client_code)} navigate={navigate}>{formatDateTime(row.occurred_at)}</AppLink>
                  <span className="mt-1 block"><Pill tone="gold">{channelLabel(more.channel ?? "walk_in")}</Pill></span><span className="mt-0.5 block text-xs tabular-nums text-task-text-muted">{row.interaction_code}</span></> : <span>Added {formatDate(row.occurred_at)}</span>}
              </Cell>
              <Cell label="Store"><span className="break-words text-task-text">{store ? store(row) : row.branch}</span></Cell>
              <Cell label="CRM person"><Person name={unknown(row.crm) ? more.crm : row.crm} /></Cell>
              <Cell label="Salesperson"><Person name={unknown(row.salesperson) ? more.salesperson : row.salesperson} /></Cell>
              <div className="col-span-full min-w-0 space-y-1 xl:col-span-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {result ? result(row) : row.status ? <Pill tone="neutral">{calmText(statusLabel?.(row.status) ?? row.status)}</Pill> : row.interaction_code ? <Pill tone="muted">No status</Pill> : null}
                  {extra?.(row)}
                </div>
                {wanted ? <p className="break-words text-task-text"><span className="text-task-text-muted">Wants: </span>{calmText(wanted)}</p> : null}
                {reason ? <p className="break-words text-task-text"><span className="text-task-text-muted">Reason: </span>{calmText(reason)}</p> : null}
                {more.remark ? <p className="line-clamp-4 break-words text-task-text" title={more.remark}><span className="text-task-text-muted">Remark: </span>{plainLine(more.remark)}</p> : null}
              </div>
              {more.files?.length ? <Cell className="col-span-full xl:col-span-1" label="Photo"><VisitPhotos files={more.files} /></Cell> : <span className="hidden text-xs text-task-text-muted xl:block">No photo</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
