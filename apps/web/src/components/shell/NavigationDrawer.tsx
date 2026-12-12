import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { LogOut, X } from "lucide-react";
import { Button } from "@/components/ui";
import { groupNavigation, type MenuItem, type PageId } from "@jewelos/core";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";

import { NavCountBadge } from "./NavCountBadge";

export function NavigationDrawer({
  badges,
  branchName,
  currentPage,
  items,
  logoUrl,
  onClose,
  onLogout,
  onNavigate,
  profileName,
  roleLabel,
}: {
  /** Counts shown next to items, by item id. */
  badges?: Readonly<Record<string, number>> | undefined;
  branchName: string;
  currentPage: PageId;
  items: readonly MenuItem[];
  logoUrl: string;
  onClose: () => void;
  onLogout: () => Promise<void>;
  onNavigate: (path: string) => void;
  profileName: string;
  roleLabel: string;
}) {
  const drawerRef = useRef<HTMLElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => drawerRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      restoreFocusRef.current?.focus();
    };
  }, [onClose]);

  const trapFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || !drawerRef.current) return;
    const focusable = [...drawerRef.current.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
    )].filter((element) => element.offsetParent !== null);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === drawerRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-[80]">
      <div aria-hidden className="absolute inset-0 bg-obsidian/70 backdrop-blur-sm duration-200 animate-in fade-in motion-reduce:animate-none" onClick={onClose} />
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className="relative flex h-full w-[min(20rem,calc(100vw_-_2.5rem))] flex-col border-r border-task-border bg-task-bg text-task-text shadow-2xl duration-300 ease-out animate-in slide-in-from-left motion-reduce:animate-none"
        id="navigation-drawer"
        onKeyDown={trapFocus}
        ref={drawerRef}
        role="dialog"
        tabIndex={-1}
      >
        <header className="relative px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))]">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <img alt="MK Jewels" className="h-4 w-auto" src={logoUrl} />
              <h2 className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-task-text-muted" id={titleId}>Navigation</h2>
            </div>
            <Button aria-label="Close navigation" className="size-11 p-0 text-task-text-muted hover:bg-task-muted hover:text-task-text" onClick={onClose} variant="ghost">
              <X />
            </Button>
          </div>
          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-task-border bg-task-muted/70 p-3">
            <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-gold-sheen text-sm font-bold text-on-gold shadow-gold">{initials(profileName)}</span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-task-text">{profileName}</span>
              <span className="mt-0.5 block truncate text-xs text-task-text-muted">{roleLabel} · {branchName}</span>
            </span>
          </div>
          <span aria-hidden className="gold-rule absolute inset-x-0 bottom-0 h-px opacity-60" />
        </header>
        <nav aria-label="Application navigation" className="flex-1 overflow-y-auto overscroll-contain p-3">
          {groupNavigation(items).map((group) => (
            <div aria-label={group.label} className="mb-3 last:mb-0" key={group.id} role="group">
              <p aria-hidden className="px-3 pb-1 text-xs font-semibold text-task-text-muted">{group.label}</p>
              <ul className="space-y-0.5">
                {group.items.map(({ id, label, path }) => {
                  const selected = currentPage === id;
                  return (
                    <li key={id}>
                      <button
                        aria-current={selected ? "page" : undefined}
                        className={cn(
                          "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors",
                          selected ? "bg-gold/15 font-semibold text-task-text" : "text-task-text hover:bg-task-muted",
                        )}
                        onClick={() => { onClose(); onNavigate(path); }}
                        type="button"
                      >
                        <span className="flex-1">{label}</span>
                        <NavCountBadge count={badges?.[id]} label="open questions for you" />
                        {selected ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-gold" /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="border-t border-task-border p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <Button className="w-full border-task-border bg-task-bg text-task-overdue hover:border-task-overdue/40 hover:bg-task-overdue/5" onClick={() => void onLogout()} variant="secondary">
            <LogOut />Sign out
          </Button>
        </div>
      </section>
    </div>
  );
}
