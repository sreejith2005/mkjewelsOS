import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Search } from "@/components/icons";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn } from "@/lib/utils";

export type Subject = Readonly<{ id: string; name: string; note?: string | undefined; mark?: string | undefined }>;

/**
 * Whom the rights are for, beside their rights: the first one is open at once on a computer, so the page is never empty; a
 * phone shows the list and then the person. `onChoose` may refuse to leave unsaved changes.
 */
export function SubjectList({ label, subjects, chosen, onChoose, children }: Readonly<{ label: string; subjects: readonly Subject[]; chosen: string | null; onChoose: (id: string | null) => boolean; children: (id: string) => ReactNode }>) {
  const desktop = useMediaQuery("(min-width: 1024px)");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = subjects.filter((item) => `${item.name} ${item.note ?? ""}`.toLowerCase().includes(needle));
  const open = chosen ?? (desktop ? subjects[0]?.id ?? null : null);
  // A phone opens the person from the top, wherever the list was.
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!desktop && chosen) detail.current?.scrollIntoView?.({ block: "start" }); }, [chosen, desktop]);
  const list = <nav aria-label={label} className="ds-card overflow-hidden lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
    <div className="sticky top-0 z-10 border-b border-task-border bg-task-bg p-3"><label className="relative block"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" /><input aria-label={`Find: ${label}`} className="field pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Find by name" type="search" value={query} /></label></div>
    {shown.length ? <ul className="divide-y divide-task-border">{shown.map((item) => <li key={item.id}><button aria-current={item.id === open} className={cn("flex min-h-12 w-full items-center gap-2 px-4 py-2 text-left hover:bg-task-muted", item.id === open && "bg-tint-gold/60")} onClick={() => { onChoose(item.id); }} type="button">
      <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold text-task-text">{item.name}</span>{item.note ? <span className="block break-words text-xs text-task-text-muted">{item.note}</span> : null}</span>
      {item.mark ? <span className="shrink-0 rounded-full bg-task-muted px-2 py-0.5 text-xs text-task-text-muted">{item.mark}</span> : null}</button></li>)}</ul> : <p className="p-6 text-center text-sm text-task-text-muted">Nobody matches.</p>}
  </nav>;
  if (!desktop) return open ? <div className="scroll-mt-24 space-y-3" ref={detail}><button className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-gold-secondary" onClick={() => onChoose(null)} type="button"><ArrowLeft className="size-4" />{label}</button>{children(open)}</div> : list;
  return <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">{list}<div className="min-w-0">{open ? children(open) : null}</div></div>;
}
