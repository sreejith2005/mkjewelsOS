import { useState, type ReactNode } from "react";
import { ChevronRight, ChevronsLeft, ChevronsRight, PanelLeft, Plus, Search, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { Drawer } from "@/features/customers/crmUi";
import type { CrmStore } from "@jewelos/core";

export type CrmV2FrameItem<T extends string> = Readonly<{ id: T; label: string; href: string; Icon: LucideIcon }>;

const STORE_NAME: Readonly<Record<CrmStore, string>> = { v1: "CRM V1", v2: "CRM V2" };

const CHOICE_KEY = "jewelos.crm-sidebar";
/** Whether this person keeps the sidebar wide or narrow on this device; null until they choose. */
function savedChoice(): boolean | null {
  try { const value = window.localStorage.getItem(CHOICE_KEY); return value === "wide" ? true : value === "narrow" ? false : null; } catch { return null; }
}

/**
 * A CRM's page frame (owner 2026-12-16): its pages in a sidebar of its own, with New Walk-in on top. On a computer
 * the sidebar stays beside the page: names beside the icons on a wide screen, or narrow with the names under the
 * icons on a smaller one and for whoever folds it. On a phone it is a menu that opens from the left.
 */
export function CrmV2Frame<T extends string>({ items, current, navigate, store, walkin, children }: {
  items: readonly CrmV2FrameItem<T>[]; current: T; navigate: (to: string) => void; store: CrmStore;
  /** New Walk-in (or Find a client); null until the person's stores are known. */
  walkin: Readonly<{ canRegister: boolean; onNew: () => void }> | null; children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [choice, setChoice] = useState(savedChoice);
  const canWiden = useMediaQuery("(min-width: 1280px)");
  const roomy = useMediaQuery("(min-width: 1440px)");
  const wide = canWiden && (choice ?? roomy);
  const name = STORE_NAME[store];
  const open = (href: string) => { setMenuOpen(false); navigate(href); };
  const choose = () => {
    setChoice(!wide);
    try { window.localStorage.setItem(CHOICE_KEY, wide ? "narrow" : "wide"); } catch { /* optional convenience */ }
  };
  const currentItem = items.find((item) => item.id === current);
  return (
    <div className="md:grid md:grid-cols-[auto_minmax(0,1fr)] md:items-start md:gap-6">
      {/* Under the app's own bar, whose bottom edge is 4rem from the top. */}
      <aside className={cn("sticky top-[4.75rem] hidden max-h-[calc(100vh_-_5.5rem)] overflow-y-auto overscroll-contain rounded-2xl border border-task-border bg-task-bg p-2 shadow-card md:block", wide ? "w-56" : "w-[5.5rem]")}>
        <div className={cn("flex items-center gap-1 pb-2", wide ? "justify-between pl-2" : "flex-col pt-1")}>
          <p className={cn("font-semibold tracking-tight text-task-text", wide ? "text-lg" : "text-xs")}>{name}</p>
          {canWiden ? (
            <button aria-expanded={wide} aria-label={wide ? "Fold the CRM sidebar" : "Open the CRM sidebar"} className="inline-flex size-9 items-center justify-center rounded-lg text-task-text-muted hover:bg-task-muted hover:text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={choose} type="button">
              {wide ? <ChevronsLeft aria-hidden className="h-4 w-4" /> : <ChevronsRight aria-hidden className="h-4 w-4" />}
            </button>
          ) : null}
        </div>
        {walkin ? (
          wide ? <NewWalkinButton canRegister={walkin.canRegister} className="mb-2 w-full" onClick={walkin.onNew} />
            : <Button className="mb-2 min-h-14 w-full flex-col gap-1 rounded-xl px-1 py-2 text-[11px] leading-tight" onClick={walkin.onNew} type="button" variant={walkin.canRegister ? "primary" : "secondary"}>
              {walkin.canRegister ? <><Plus aria-hidden className="h-5 w-5" /><span>New <span className="whitespace-nowrap">Walk-in</span></span></> : <><Search aria-hidden className="h-5 w-5" /><span>Find a client</span></>}
            </Button>
        ) : null}
        <FrameNav current={current} items={items} name={name} narrow={!wide} onOpen={open} />
      </aside>

      <button aria-expanded={menuOpen} aria-haspopup="dialog" className="mb-4 flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-task-border bg-task-bg px-3.5 text-left text-sm shadow-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold md:hidden"
        onClick={() => setMenuOpen(true)} type="button">
        <PanelLeft aria-hidden className="h-5 w-5 shrink-0 text-gold-secondary" />
        <span className="shrink-0 font-semibold text-task-text">{name}</span>
        <span className="min-w-0 flex-1 truncate text-right text-task-text-muted">{currentItem?.label}</span>
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-task-text-muted" />
      </button>
      {menuOpen ? (
        <Drawer onClose={() => setMenuOpen(false)} side="left" title={name}>
          {walkin ? <NewWalkinButton canRegister={walkin.canRegister} className="mb-3 w-full" onClick={() => { setMenuOpen(false); walkin.onNew(); }} /> : null}
          <FrameNav current={current} items={items} name={`${name} menu`} onOpen={open} />
        </Drawer>
      ) : null}

      <div className="min-w-0">{children}</div>
    </div>
  );
}

function FrameNav<T extends string>({ items, current, name, narrow = false, onOpen }: {
  items: readonly CrmV2FrameItem<T>[]; current: T; name: string; narrow?: boolean; onOpen: (href: string) => void;
}) {
  return (
    <nav aria-label={name}>
      <ul className="space-y-1">
        {items.map(({ id, label, href, Icon }) => {
          const active = id === current;
          return (
            <li key={id}>
              <a aria-current={active ? "page" : undefined} className={cn(
                "flex rounded-xl font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
                narrow ? "min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-center text-[11px] leading-tight" : "min-h-11 items-center gap-3 px-3 text-sm",
                active ? "bg-gold/25 text-task-text ring-1 ring-inset ring-gold/50" : "text-task-text-muted hover:bg-task-muted hover:text-task-text",
              )} href={href} onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                event.preventDefault();
                onOpen(href);
              }}>
                <Icon aria-hidden className={cn("h-[18px] w-[18px] shrink-0", active && "text-gold-secondary")} />{label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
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
