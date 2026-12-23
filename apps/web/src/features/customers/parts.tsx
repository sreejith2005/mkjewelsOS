import { useId, useState, type ReactNode } from "react";
import { ChevronDown, History } from "@/components/icons";
import { customerTag, customerTags, type CustomerTag, type CustomerTagTone } from "@jewelos/core";
import { cn } from "@/lib/utils";

/**
 * Building blocks of the customer master screens. Every screen uses these so
 * labels, values and tags look the same everywhere: labels in one muted
 * colour and size, values in the main text colour, one row per fact.
 */

const TONE: Record<CustomerTagTone, string> = {
  client: "border-transparent bg-tint-green text-tint-green-ink",
  lead: "border-transparent bg-tint-slate text-tint-slate-ink",
  danger: "border-transparent bg-tint-rose text-tint-rose-ink",
  warning: "border-transparent bg-tint-amber text-tint-amber-ink",
  gold: "border-transparent bg-tint-gold text-tint-gold-ink",
  neutral: "border-task-border bg-task-muted text-task-text",
  // Ticket size, from the deepest gold down to plain.
  tier_top: "border-gold bg-gold-sheen text-on-gold shadow-gold",
  tier_high: "border-gold bg-gold/35 text-task-text",
  tier_mid: "border-gold/60 bg-gold/15 text-task-text",
  tier_base: "border-task-border bg-task-bg text-task-text",
};

export function Tag({ tag, className }: { tag: CustomerTag; className?: string }) {
  return (
    <span className={cn("inline-flex h-5 max-w-full items-center whitespace-nowrap rounded-full border px-2 text-xs font-semibold", TONE[tag.tone], className)} title={tag.label}>
      <span className="truncate">{tag.label}</span>
    </span>
  );
}

/** Client or lead, then the customer's categories. */
export function Tags({ segment, keys, className }: { segment: string | null | undefined; keys: readonly string[] | null | undefined; className?: string }) {
  return <span className={cn("flex min-w-0 flex-wrap gap-1", className)}>{customerTags(segment, keys).map((tag) => <Tag key={tag.key} tag={tag} />)}</span>;
}

/**
 * A customer's tags split by meaning, so a list can give each its own column:
 * the ticket size, the stores, the franchise, and every other category
 * (data problems, Do not call, Referred…) in the order the database gives.
 */
export function splitTags(keys: readonly string[] | null | undefined, segment?: string | null) {
  const tier: CustomerTag[] = []; const stores: string[] = []; const other: CustomerTag[] = []; let franchise: string | null = null;
  for (const key of keys ?? []) {
    if (key.startsWith("tier:")) tier.push(customerTag(key));
    else if (key.startsWith("store:")) stores.push(key.slice("store:".length));
    else if (key.startsWith("franchise:")) franchise = key.slice("franchise:".length);
    // A probable buyer (0555) says so in the Type column, not again as a category.
    else if (key === "marked_buyer" && segment !== undefined && segment !== "buyer") continue;
    else other.push(customerTag(key));
  }
  return { tier, stores, franchise, other };
}

/** Client, Probable buyer or Lead, with the ticket size beside it. */
export function SegmentTags({ segment, keys, className }: { segment: string | null | undefined; keys: readonly string[] | null | undefined; className?: string }) {
  // The type reads the categories too: "marked_buyer" makes a non-client a probable buyer (0555).
  const [type] = customerTags(segment, keys);
  const { tier } = splitTags(keys);
  return <span className={cn("flex min-w-0 flex-wrap gap-1", className)}>{type ? <Tag tag={type} /> : null}{tier.map((tag) => <Tag key={tag.key} tag={tag} />)}</span>;
}

/** A titled card holding rows of facts. Cards with `collapsible` fold away. */
export function InfoCard({ title, count, children, collapsible = false, defaultOpen = true, action, className }: {
  title: string; count?: number | undefined; children: ReactNode; collapsible?: boolean; defaultOpen?: boolean; action?: ReactNode; className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const heading = <>{title}{count !== undefined ? <span className="ml-2 rounded bg-task-muted px-1.5 text-xs font-semibold tabular-nums text-task-text-muted">{count}</span> : null}</>;
  return (
    <section className={cn("ds-card min-w-0 px-4 py-3 sm:px-5", className)}>
      <header className="flex min-h-11 items-center gap-2">
        {collapsible ? (
          <button aria-controls={bodyId} aria-expanded={open} className="flex min-h-10 flex-1 items-center justify-between gap-2 text-left text-[1.0625rem] font-extrabold tracking-[-0.02em] text-task-text" onClick={() => setOpen((value) => !value)} type="button">
            <span>{heading}</span>
            <ChevronDown aria-hidden className={cn("h-4 w-4 text-task-text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </button>
        ) : <h2 className="flex-1 text-[1.0625rem] font-extrabold tracking-[-0.02em] text-task-text">{heading}</h2>}
        {action}
      </header>
      {open ? <div className="px-3 py-0.5" id={bodyId}>{children}</div> : null}
    </section>
  );
}

export type EarlierValue = Readonly<{ value: string; source: string; date: string }>;

/**
 * One fact: label on the left, value on the right; long values move under the
 * label so words never break into pieces on a phone. Earlier values stay
 * hidden until "earlier" is opened.
 */
export function InfoRow({ label, children, empty = false, earlier = [], current, stacked = false }: {
  label: string; children?: ReactNode; empty?: boolean; earlier?: readonly EarlierValue[]; current?: string | null | undefined;
  /** Value under the label, for values with links or lists. */
  stacked?: boolean;
}) {
  const [showHistory, setShowHistory] = useState(false);
  const long = !empty && (stacked || (typeof children === "string" && children.length > 28));
  return (
    <div className="border-b border-task-border/70 py-2 last:border-b-0">
      <div className={cn("gap-x-4", long ? "block" : "flex items-baseline justify-between")}>
        <dt className="shrink-0 text-[13px] text-task-text-muted">{label}</dt>
        <dd className={cn("min-w-0 break-words text-sm font-medium text-task-text", long ? "mt-0.5" : "text-right")}>
          {empty ? <span aria-label="Not recorded" className="font-normal text-task-text-muted">—</span> : children}
        </dd>
      </div>
      {earlier.length > 0 ? (
        <div className="mt-0.5">
          <button aria-expanded={showHistory} className="inline-flex min-h-7 items-center gap-1 text-xs font-semibold text-gold-secondary" onClick={() => setShowHistory((value) => !value)} type="button">
            <History aria-hidden className="h-3.5 w-3.5" />{showHistory ? "Hide history" : `${earlier.length} earlier ${earlier.length === 1 ? "value" : "values"}`}
          </button>
          {showHistory ? (
            <ul className="mt-1 space-y-1.5 rounded-lg bg-task-muted p-2.5 text-[13px]">
              {current ? <li className="text-task-text-muted">Now from {current}</li> : null}
              {earlier.map((item, index) => (
                <li className="text-task-text" key={`${item.value}:${index}`}>
                  <span className="break-words">{item.value}</span>
                  <span className="block text-xs text-task-text-muted">{item.source}{item.date ? `, ${item.date}` : ""}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
