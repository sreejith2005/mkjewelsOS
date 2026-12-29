import type { IconType } from "@/components/icons/createIcon";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CornerDownLeft, Search } from "@/components/icons";
import { groupNavigation, matchesNavigationQuery, type PageId } from "@jewelos/core";
import { cn } from "@/lib/utils";
import { navItemSelected, type ShellNavItem } from "./ApplicationShell";
import { useBackLayer } from "@/lib/backStack";

export type SwitcherAction = Readonly<{
  id: string;
  Icon: IconType;
  label: string;
  description: string;
  run: () => void;
}>;

type Entry = Readonly<{ key: string; group: string; label: string; description: string | undefined; Icon: IconType; run: () => void; current: boolean }>;

/**
 * Ctrl K / Cmd K: go to any section this person may open, or run a shell
 * action (assign a task, change theme). It searches section names and
 * descriptions only, never records, and lists only what the accessible menu
 * already offers. Loaded on first use so it stays off the startup bundle.
 */
export function SectionSwitcher({ actions, currentPage, navigate, onClose, sections }: Readonly<{
  actions: readonly SwitcherAction[];
  currentPage: PageId;
  navigate: (path: string) => void;
  onClose: () => void;
  sections: readonly ShellNavItem[];
}>) {
  // Back (browser, phone) closes it, one step at a time (lib/backStack).
  useBackLayer(onClose);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const listId = useId();
  const titleId = useId();

  useEffect(() => {
    restoreFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    input.current?.focus();
    return () => restoreFocus.current?.focus?.();
  }, []);

  const entries = useMemo<readonly Entry[]>(() => {
    const sectionEntries = groupNavigation(sections).flatMap((group) => group.items.flatMap((item) => [
      ...(matchesNavigationQuery(query, item.label, item.description)
        ? [{ key: `section-${item.navKey ?? item.id}`, group: group.label, label: item.label, description: item.description, Icon: item.Icon, current: navItemSelected(item, currentPage) && !item.children?.some((child) => child.selected), run: () => navigate(item.path) }] : []),
      // The pages inside an entry (a CRM's Walk-in, Dashboard, ...) are found by their own name or the entry's.
      ...(item.children ?? []).filter((child) => matchesNavigationQuery(query, `${item.label} ${child.label}`, undefined))
        .map((child) => ({ key: `section-${item.navKey ?? item.id}-${child.key}`, group: group.label, label: `${item.label}: ${child.label}`, description: undefined, Icon: child.Icon, current: child.selected && !child.pages?.some((page) => page.selected), run: () => navigate(child.path) })),
      ...(item.children ?? []).flatMap((child) => child.pages ?? []).filter((page) => matchesNavigationQuery(query, `${item.label} ${page.label}`, page.hint))
        .map((page) => ({ key: `section-${item.navKey ?? item.id}-page-${page.key}`, group: group.label, label: `${item.label}: ${page.label}`, description: page.hint, Icon: page.Icon, current: page.selected, run: () => navigate(page.path) })),
    ]));
    const actionEntries = actions
      .filter((action) => matchesNavigationQuery(query, action.label, action.description))
      .map((action) => ({ key: `action-${action.id}`, group: "Actions", label: action.label, description: action.description, Icon: action.Icon, current: false, run: action.run }));
    return [...actionEntries, ...sectionEntries];
  }, [actions, currentPage, navigate, query, sections]);

  useEffect(() => { setActive(0); }, [query]);
  const choose = (entry: Entry | undefined) => {
    if (!entry) return;
    onClose();
    entry.run();
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(index + 1, entries.length - 1)); return; }
    if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); return; }
    if (event.key === "Enter") { event.preventDefault(); choose(entries[active]); }
  };
  const activeKey = entries[active]?.key;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-obsidian/50 px-4 pt-[12vh] backdrop-blur-sm duration-150 animate-in fade-in" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div aria-labelledby={titleId} aria-modal="true" className="w-full max-w-xl overflow-hidden ds-card text-task-text shadow-lift duration-200 animate-in fade-in zoom-in-95" onKeyDown={onKeyDown} role="dialog">
        <h2 className="sr-only" id={titleId}>Find a section</h2>
        <div className="flex items-center gap-3 border-b border-task-border px-4">
          <Search aria-hidden className="size-5 text-task-text-muted" />
          <input
            aria-activedescendant={activeKey ? `${listId}-${activeKey}` : undefined}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded="true"
            aria-label="Search sections and actions"
            className="min-h-14 flex-1 bg-transparent text-base text-task-text placeholder:text-task-text-muted focus:outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Go to a section or run an action…"
            ref={input}
            role="combobox"
            value={query}
          />
          <kbd className="rounded-md border border-task-border px-1.5 text-xs font-semibold text-task-text-muted">Esc</kbd>
        </div>
        <ul className="max-h-[min(60vh,28rem)] overflow-y-auto p-2" id={listId} role="listbox">
          {entries.map((entry, index) => {
            const firstOfGroup = entries[index - 1]?.group !== entry.group;
            const Icon = entry.Icon;
            return (
              <li key={entry.key} role="presentation">
                {firstOfGroup ? <p aria-hidden className="px-3 pb-1 pt-3 text-xs font-semibold text-task-text-muted">{entry.group}</p> : null}
                <div
                  aria-selected={index === active}
                  className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-3 py-2", index === active ? "bg-gold/10 text-task-text" : "text-task-text")}
                  id={`${listId}-${entry.key}`}
                  onClick={() => choose(entry)}
                  onMouseMove={() => setActive(index)}
                  role="option"
                >
                  <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl", index === active ? "bg-gold-sheen text-on-gold" : "bg-task-muted text-task-text-muted")}><Icon className="size-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{entry.label}{entry.current ? <span className="ml-2 text-xs font-medium text-task-text-muted">Current</span> : null}</span>
                    {entry.description ? <span className="block truncate text-xs text-task-text-muted">{entry.description}</span> : null}
                  </span>
                  {index === active ? <CornerDownLeft aria-hidden className="size-4 shrink-0 text-task-text-muted" /> : null}
                </div>
              </li>
            );
          })}
          {entries.length === 0 ? <li className="px-3 py-8 text-center text-sm text-task-text-muted" role="presentation">Nothing matches “{query.trim()}”.</li> : null}
        </ul>
      </div>
    </div>
  );
}
