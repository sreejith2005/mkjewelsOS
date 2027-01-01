import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "@/components/icons";
import { titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CUSTOMER_STAGE_LABELS, daysAgoLabel, type CustomerListFilterOptions, type CustomerListRow, type CustomerTableField, type CustomerTableSort } from "@jewelos/core";
import { customerColumnText } from "@jewelos/core/customerColumns";
import { formatDate } from "./format";
import { CUSTOMER_SOURCE_BASIS } from "./sourceWords";
import { SegmentTags, splitTags } from "./parts";

/** The columns the list draws in its own way, with their short headings; every other field is plain text. */
export const LIST_COLUMN_LABELS: Readonly<Record<string, string>> = {
  segment: "Type", lifecycle_stage: "Stage", city: "Location", source: "Source", last_contacted_at: "Last contact", next_follow_up_at: "Next follow-up", interaction_count: "Contacts",
};
const LIST_SORTABLE = new Set(["segment", "lifecycle_stage", "city", "source", "last_contacted_at", "interaction_count"]);
const NEWEST_FIRST = new Set(["date", "datetime", "number"]);

export const isListColumn = (key: string) => key in LIST_COLUMN_LABELS;
export const columnSortable = (key: string, field?: CustomerTableField) => key === "name" || LIST_SORTABLE.has(key) || Boolean(field?.sortable);

/** The next sort when a heading is pressed: dates and numbers start with the newest or largest. */
export function nextColumnSort(current: CustomerTableSort | undefined, key: string, field?: CustomerTableField): CustomerTableSort {
  const first = NEWEST_FIRST.has(field?.type ?? "") || key === "last_contacted_at" || key === "interaction_count" ? "desc" : "asc";
  if (current?.field !== key) return { field: key, dir: first };
  return { field: key, dir: current.dir === "asc" ? "desc" : "asc" };
}

/** A heading that sorts when it can. */
export function ColumnHeading({ label, column, field, sort, onSort, className }: {
  label: string; column: string; field?: CustomerTableField | undefined; sort: CustomerTableSort | undefined; onSort: (sort: CustomerTableSort) => void; className?: string;
}) {
  const dir = sort?.field === column ? sort.dir : null;
  return (
    <span aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined} className={cn("min-w-0", className)} role="columnheader">
      {columnSortable(column, field) ? (
        <button className="-mx-1 -my-2 inline-flex min-h-9 max-w-[calc(100%+0.5rem)] items-center gap-1 rounded px-1 align-middle font-semibold hover:text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onSort(nextColumnSort(sort, column, field))} type="button">
          <span className="truncate">{label}</span>{dir === "asc" ? <ArrowUp aria-hidden className="h-3.5 w-3.5 shrink-0" /> : dir === "desc" ? <ArrowDown aria-hidden className="h-3.5 w-3.5 shrink-0" /> : null}
        </button>
      ) : <span className="block truncate" title={label}>{label}</span>}
    </span>
  );
}

export function sourceLabel(options: CustomerListFilterOptions | null, source: string | null): string {
  if (!source) return "";
  return options?.first_sources.find((item) => item.value === source)?.label ?? titleCase(source);
}

/** Today in India, as YYYY-MM-DD: follow-up dates are compared by the business day. */
export function indiaDay(iso: string | number | Date): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function ContactCell({ row, compact = false }: { row: CustomerListRow; compact?: boolean }) {
  // A reached contact and a try that did not reach them are never confused.
  const reached = row.last_contacted_at ? daysAgoLabel(row.last_contacted_at) : null;
  const tried = row.last_attempt_at && (!row.last_contacted_at || row.last_attempt_at > row.last_contacted_at) ? daysAgoLabel(row.last_attempt_at) : null;
  return (
    <span className={cn("block min-w-0", compact && "text-right")}>
      <span className={cn("block truncate text-sm", reached ? "font-medium text-task-text" : "text-task-text-muted")}>{reached ?? (row.last_attempt_at ? "Not reached" : "Never")}</span>
      {tried ? <span className="block truncate text-xs text-task-text-muted">Tried {tried === "Today" || tried === "Yesterday" ? tried.toLowerCase() : tried}</span> : null}
    </span>
  );
}

export function FollowUpCell({ iso, today }: { iso: string | null; today: string }) {
  if (!iso) return <span className="text-sm text-task-text-muted">—</span>;
  const day = indiaDay(iso);
  const overdue = day < today;
  return (
    <span className={cn("block truncate text-sm", overdue ? "font-semibold text-danger" : day === today ? "font-semibold text-task-text" : "text-task-text")}>
      {overdue ? "Overdue · " : day === today ? "Today · " : ""}{formatDate(iso)}
    </span>
  );
}

export function PlaceCell({ row, severalFranchises }: { row: CustomerListRow; severalFranchises: boolean }) {
  const { stores } = splitTags(row.tags, row.segment);
  const place = row.place ?? row.city;
  const where = [stores.join(", "), severalFranchises ? row.franchise : null].filter(Boolean);
  return (
    <>
      <span className="block truncate text-sm text-task-text">{place ?? <span className="text-task-text-muted">—</span>}</span>
      {where.length ? <span className="block truncate text-xs text-task-text-muted"><span>{where.join(" · ")}</span></span> : null}
    </>
  );
}

/** The standard source, and under it the sheet of the first record. Before migration 0681 has reached the client: the source as recorded. */
export function SourceCell({ row, options }: { row: CustomerListRow; options: CustomerListFilterOptions | null }) {
  const source = row.source;
  if (!source) return <span className="block truncate text-[13px] text-task-text">{row.first_origin ?? sourceLabel(options, row.first_source)}</span>;
  const where = [source.sheet, source.sheets > 1 ? `and ${source.sheets - 1} more` : null].filter(Boolean).join(" ");
  return (
    <span className="block min-w-0" title={`${source.label}. ${CUSTOMER_SOURCE_BASIS[source.basis]}${where ? `. In ${where}` : ""}`}>
      <span className="block truncate text-[13px] text-task-text">{source.label}</span>
      {source.sheet ? <span className="block truncate text-xs text-task-text-muted">{source.sheets > 1 ? `${source.sheets} sheets` : source.sheet}</span> : null}
    </span>
  );
}

export type CellContext = Readonly<{ options: CustomerListFilterOptions | null; today: string; severalFranchises: boolean; fields: ReadonlyMap<string, CustomerTableField> }>;

/** One cell of the list, whatever the column; empty values say so. */
export function columnCell(key: string, row: CustomerListRow, context: CellContext): ReactNode {
  if (key === "segment") return <SegmentTags keys={row.tags} segment={row.segment} />;
  if (key === "lifecycle_stage") return <span className="block truncate text-[13px] text-task-text">{CUSTOMER_STAGE_LABELS[row.lifecycle_stage] ?? titleCase(row.lifecycle_stage)}</span>;
  if (key === "city") return <PlaceCell row={row} severalFranchises={context.severalFranchises} />;
  if (key === "first_source") return <span className="block truncate text-[13px] text-task-text">{row.first_origin ?? sourceLabel(context.options, row.first_source)}</span>;
  if (key === "source") return <SourceCell options={context.options} row={row} />;
  if (key === "last_contacted_at") return <ContactCell row={row} />;
  if (key === "next_follow_up_at") return <FollowUpCell iso={row.next_follow_up_at} today={context.today} />;
  if (key === "interaction_count") {
    return <span className="block text-[13px] tabular-nums text-task-text" title={`${row.interaction_count} contacts, ${row.successful_interaction_count} reached`}>{row.interaction_count}<span className="text-task-text-muted"> / {row.successful_interaction_count}</span></span>;
  }
  const text = customerColumnText(context.fields.get(key), key, row.values?.[key]);
  return <span className="block truncate text-[13px] text-task-text" title={text || undefined}>{text || <span className="text-task-text-muted">—</span>}</span>;
}

/** The phone card already shows these; the other chosen columns follow as label and value. */
const ON_CARD = new Set(["segment", "city", "last_contacted_at", "next_follow_up_at"]);
const CARD_VALUES = 4;

export function CardColumns({ columns, row, context }: { columns: readonly string[]; row: CustomerListRow; context: CellContext }) {
  const [open, setOpen] = useState(false);
  const extra = columns.filter((key) => !ON_CARD.has(key));
  if (!extra.length) return null;
  const shown = open ? extra : extra.slice(0, CARD_VALUES);
  return (
    <div className="col-span-full mt-1">
      <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1">
        {shown.map((key) => (
          <div className="contents" key={key}>
            <dt className="truncate text-xs leading-5 text-task-text-muted">{LIST_COLUMN_LABELS[key] ?? context.fields.get(key)?.label ?? key}</dt>
            <dd className="min-w-0">{columnCell(key, row, context)}</dd>
          </div>
        ))}
      </dl>
      {extra.length > CARD_VALUES ? (
        <button aria-expanded={open} className="relative z-10 -ml-1 min-h-11 rounded-md px-1 text-xs font-semibold text-gold-secondary underline underline-offset-2" onClick={() => setOpen((value) => !value)} type="button">
          {open ? "Less" : `More (${extra.length - CARD_VALUES})`}
        </button>
      ) : null}
    </div>
  );
}

/** The height of an element, kept up to date, so headings can stay right under a bar whose height changes. */
export function useElementHeight<T extends HTMLElement>(): [(node: T | null) => void, number] {
  const [height, setHeight] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const attach = useCallback((node: T | null) => {
    observer.current?.disconnect();
    if (!node || typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(() => setHeight(node.offsetHeight));
    observer.current.observe(node);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [attach, height];
}

/** True when a press on a row was meant for something in it, or was the end of selecting text. */
export function pressWasForSomethingElse(target: EventTarget): boolean {
  return (target instanceof Element && Boolean(target.closest("a,button,input,label,select"))) || Boolean(window.getSelection?.()?.toString());
}
