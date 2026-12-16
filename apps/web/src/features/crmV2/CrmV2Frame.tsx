import { useEffect, useRef, type ReactNode } from "react";
import { Plus, Search, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { CrmStore } from "@jewelos/core";

export type CrmV2FrameItem<T extends string> = Readonly<{ id: T; label: string; href: string; Icon: LucideIcon }>;

/** Each CRM's name and what it shows: CRM V1 also gets what CRM V2 collects, never the reverse (migration 0567). */
const STORE: Readonly<Record<CrmStore, Readonly<{ name: string; about: string }>>> = {
  v1: { name: "CRM V1", about: "Main client database, with new walk-ins, forms and FMS from CRM V2." },
  v2: { name: "CRM V2", about: "CRM V2 clients only. Nothing from CRM V1 comes here." },
};

/**
 * A CRM's page frame (owner design 2026-12-15): the section's name with New Walk-in at the top right, then its
 * pages as one bar of icon tabs. On a phone the bar is one row that scrolls sideways and pages carry their own
 * heading. A client's page and a visit's form (`compact`) keep the bar and the CRM's name only.
 */
export function CrmV2Frame<T extends string>({ items, current, navigate, store, compact = false, action, children }: {
  items: readonly CrmV2FrameItem<T>[]; current: T; navigate: (to: string) => void; store: CrmStore; compact?: boolean; action?: ReactNode; children: ReactNode;
}) {
  const activeRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => { activeRef.current?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [current]);
  return (
    <div>
      {compact ? null : (
        <div className="mb-4 hidden items-end justify-between gap-4 md:flex">
          <div className="min-w-0">
            <p className="text-[1.75rem] font-semibold leading-tight tracking-tight text-task-text">{STORE[store].name}</p>
            <p className="mt-0.5 text-sm text-task-text-muted">{STORE[store].about}</p>
          </div>
          {action}
        </div>
      )}
      {/* The two CRMs look the same, so a phone and a client's or visit's page say which one this is. */}
      <p className={cn("mb-2 text-xs text-task-text-muted", !compact && "md:hidden")}><span className="font-semibold text-task-text">{STORE[store].name}</span> · {STORE[store].about}</p>
      <nav aria-label={STORE[store].name} className="scroll-x no-scrollbar -mx-4 mb-4 px-4 sm:-mx-6 sm:px-6 md:mx-0 md:rounded-2xl md:border md:border-task-border md:bg-task-bg md:p-1 md:shadow-card">
        <ul className="flex min-w-max gap-1 md:min-w-full">
          {items.map(({ id, label, href, Icon }) => {
            const active = id === current;
            return (
              <li className="md:flex-1" key={id}>
                <a aria-current={active ? "page" : undefined} className={cn(
                  "flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3.5 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none md:gap-1.5 md:px-1.5 md:text-[13px] xl:gap-2 xl:px-2 xl:text-sm",
                  active ? "bg-gold/25 text-task-text ring-1 ring-inset ring-gold/50" : "text-task-text-muted hover:bg-task-muted hover:text-task-text",
                )} href={href} onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                  event.preventDefault();
                  navigate(href);
                }} ref={active ? activeRef : undefined}>
                  <Icon aria-hidden className={cn("hidden h-[18px] w-[18px] shrink-0 xl:block", active && "text-gold-secondary")} />{label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      {children}
    </div>
  );
}

/** New Walk-in, or a look-up for someone who may not add walk-ins. */
export function NewWalkinButton({ canRegister, onClick, className }: { canRegister: boolean; onClick: () => void; className?: string }) {
  return (
    <Button className={cn("min-h-11 shrink-0 rounded-xl px-5", className)} onClick={onClick} type="button" variant={canRegister ? "primary" : "secondary"}>
      {canRegister ? <><Plus aria-hidden className="h-4 w-4" />New Walk-in</> : <><Search aria-hidden className="h-4 w-4" />Find a client</>}
    </Button>
  );
}
