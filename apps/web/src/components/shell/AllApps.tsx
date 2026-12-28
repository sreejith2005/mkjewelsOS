import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { groupNavigation, matchesNavigationQuery, orderSidebarItems, sidebarItemKey, type PageId } from "@jewelos/core";
import { LogOut, Moon, Plus, Search, SlidersHorizontal, Sun, X, type IconType } from "@/components/icons";
import { IconTile } from "@/components/kit";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { ProfilePhotoButtons } from "@/features/profile/ProfilePhotoButtons";
import type { Theme } from "@/components/ThemeToggle";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { navItemSelected, type ShellNavItem } from "./ApplicationShell";
import { pageTone } from "./ClassicChrome";
import { SidebarOrderEditor } from "./SidebarOrderEditor";
import type { SidebarOrder } from "./useSidebarOrder";
import { useBackLayer } from "@/lib/backStack";

/**
 * Every section the person may open: an app launcher over the whole screen on a phone, a sidebar at the left edge on a
 * computer. Choosing a section opens it and closes this. Typing also finds the pages inside a section. The company's own order replaces the groups when it is set.
 */
export function AllApps({ badges, branchName, currentPage, descriptions, extra, items, logoUrl, onClose, onLogout, onNavigate, onNewTask, onThemeChange, profileId, profileName, roleLabel, sidebarOrder, theme }: Readonly<{
  badges?: Readonly<Record<string, number>> | undefined; branchName: string; currentPage: PageId; descriptions?: ReadonlyMap<PageId, string>; /** Developer Mode, for the Super Admin. */ extra?: ReactNode; items: readonly ShellNavItem[]; logoUrl: string;
  onNewTask?: (() => void) | undefined; onClose: () => void; onLogout: () => Promise<void>; onNavigate: (path: string) => void; onThemeChange: (theme: Theme) => void; profileId: string; profileName: string; roleLabel: string; sidebarOrder?: SidebarOrder; theme: Theme;
}>) {
  // Back (browser, phone) closes it, one step at a time (lib/backStack).
  useBackLayer(onClose);
  const computer = useMediaQuery("(min-width: 768px)");
  const panel = useRef<HTMLElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const editorOpen = useRef(false);
  const showEditor = (open: boolean) => { editorOpen.current = open; setEditing(open); };
  const groups = groupNavigation(items);
  const all = groups.flatMap((group) => group.items);
  const order = sidebarOrder?.order;
  const wanted = query.trim();

  useEffect(() => {
    restore.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => { if (!panel.current?.contains(document.activeElement)) panel.current?.focus(); });
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !editorOpen.current) { event.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => { window.cancelAnimationFrame(frame); document.removeEventListener("keydown", onKey); document.body.style.overflow = overflow; restore.current?.focus(); };
  }, [onClose]);

  const trap = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || !panel.current) return;
    const list = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled]),input,a[href]")].filter((element) => element.offsetParent !== null);
    const [first, last] = [list[0], list.at(-1)];
    if (!first || !last) return;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  const open = (path: string) => { onClose(); onNavigate(path); };

  const app = (item: ShellNavItem) => {
    const selected = navItemSelected(item, currentPage);
    const count = badges?.[item.id];
    const Icon = item.Icon as IconType;
    if (computer) return <li key={sidebarItemKey(item)}><button aria-current={selected ? "page" : undefined} className={cn("flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px]", selected ? "bg-tint-gold font-bold text-tint-gold-ink" : "font-medium text-task-text hover:bg-task-muted")} onClick={() => open(item.path)} onFocus={item.preload} onPointerEnter={item.preload} title={item.description ?? descriptions?.get(item.id)} type="button">
      <Icon className={cn("shrink-0", !selected && "text-task-text-muted")} size={22} weight={selected ? "fill" : "regular"} /><span className="min-w-0 flex-1 break-words">{item.label}</span>{count ? <span aria-label={`${count} open questions for you`} className="min-w-5 rounded-full bg-tint-rose px-1.5 text-center text-xs font-bold leading-5 text-tint-rose-ink" role="status">{count}</span> : null}
    </button></li>;
    return <li key={sidebarItemKey(item)}><button aria-current={selected ? "page" : undefined} className={cn("flex w-full flex-col items-center gap-2 rounded-2xl px-1 py-2 text-center text-[13px] font-semibold leading-[1.0625rem] text-task-text hover:bg-task-text/5", selected && "bg-tint-gold/70")} onClick={() => open(item.path)} onFocus={item.preload} onPointerEnter={item.preload} title={item.description ?? descriptions?.get(item.id)} type="button">
      <span className="relative"><IconTile icon={item.Icon as IconType} size={56} tone={pageTone(item.id)} />{count ? <span aria-label={`${count} open questions for you`} className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-hero px-1 text-center text-xs font-bold leading-5 text-hero-text dark:bg-gold dark:text-on-gold" role="status">{count}</span> : null}</span>
      <span className="max-w-full break-words">{item.label}</span>
    </button></li>;
  };
  const grid = computer ? "space-y-0.5" : "grid grid-cols-4 gap-x-1 gap-y-2 sm:grid-cols-5";
  const found = wanted ? all.flatMap((item) => [
    ...(matchesNavigationQuery(wanted, item.label, item.description ?? descriptions?.get(item.id)) ? [{ key: sidebarItemKey(item), label: item.label, Icon: item.Icon as IconType, id: item.id, path: item.path }] : []),
    ...(item.children ?? []).filter((child) => matchesNavigationQuery(wanted, `${item.label} ${child.label}`)).map((child) => ({ key: `${sidebarItemKey(item)}-${child.key}`, label: `${item.label}: ${child.label}`, Icon: child.Icon as IconType, id: item.id, path: child.path })),
  ]) : null;
  const footButton = "flex min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-tint-slate px-3 text-sm font-semibold text-tint-slate-ink hover:brightness-95";

  return (
    <div className="fixed inset-0 z-[80]">
      <div aria-hidden className="absolute inset-0 hidden bg-hero/45 duration-150 animate-in fade-in motion-reduce:animate-none md:block" onClick={onClose} />
      <section aria-hidden={editing || undefined} aria-labelledby={titleId} aria-modal="true" className="absolute inset-0 flex flex-col bg-obsidian outline-none duration-200 animate-in fade-in slide-in-from-bottom-4 motion-reduce:animate-none md:right-auto md:w-[20rem] md:border-r md:border-task-border md:bg-task-bg md:shadow-lift md:slide-in-from-bottom-0 md:slide-in-from-left-8" id="navigation-drawer" onKeyDown={trap} ref={panel} role="dialog" tabIndex={-1}>
        <h2 className="sr-only" id={titleId}>Navigation</h2>
        <header className="shrink-0 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-5 md:pt-4">
          <div className="flex items-center gap-1">{computer ? <span className="flex-1"><button aria-label="MK Jewels, go to Home" className="flex min-h-11 items-center rounded-xl px-2 hover:bg-task-muted" onClick={() => open("/")} type="button"><img alt="" className="h-auto w-32" src={logoUrl} /></button></span> : <p aria-hidden className="flex-1 text-[1.625rem] font-extrabold leading-8 tracking-[-0.02em] text-task-text">All apps</p>}
            {sidebarOrder?.save ? <button aria-haspopup="dialog" aria-label="Customize sidebar" className="grid size-11 place-items-center rounded-full text-task-text hover:bg-task-text/5" onClick={() => showEditor(true)} title="Customize sidebar" type="button"><SlidersHorizontal size={21} /></button> : null}
            <button aria-label="Close navigation" className="grid size-11 place-items-center rounded-full text-task-text hover:bg-task-text/5" onClick={onClose} type="button"><X size={22} /></button></div>
          <label className="mt-2 flex h-12 items-center gap-3 rounded-full bg-task-bg px-4 ring-1 ring-inset ring-task-border md:h-11 md:bg-task-muted md:ring-0 focus-within:ring-2 focus-within:ring-gold"><Search className="shrink-0 text-task-text-muted" size={20} /><input aria-label="Find a section" autoComplete="off" className="h-full min-w-0 flex-1 bg-transparent text-base text-task-text outline-none placeholder:text-task-text-muted focus-visible:ring-0 focus-visible:ring-offset-0" onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key !== "Enter") return; event.preventDefault(); if (found?.[0]) open(found[0].path); }} placeholder="Find a section or page" type="search" value={query} /></label>
        </header>
        <nav aria-label="Application navigation" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 md:px-4">
          {found ? found.length ? <ul className="space-y-1">{found.map((entry) => <li key={entry.key}><button className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 text-left text-[15px] font-semibold text-task-text hover:bg-task-text/5" onClick={() => open(entry.path)} type="button"><IconTile icon={entry.Icon} size={40} tone={pageTone(entry.id)} />{entry.label}</button></li>)}</ul> : <p className="px-2 py-8 text-center text-sm text-task-text-muted" role="status">No section has this name.</p>
            : order?.length ? <ul className={cn(grid, "pt-1")}>{orderSidebarItems(all, order).map(app)}</ul>
            : groups.map((group) => <div aria-label={group.label} className="pt-3 first:pt-0" key={group.id} role="group"><p aria-hidden className="px-2 pb-1.5 text-sm font-bold text-task-text-muted">{group.label}</p><ul className={grid}>{group.items.map(app)}</ul></div>)}
        </nav>
        <footer className="shrink-0 border-t border-task-border bg-task-bg px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          <div className="flex items-center gap-3"><PersonAvatar id={profileId} name={profileName} size={42} tone="gold" /><div className="min-w-0 flex-1"><p className="truncate text-[15px] font-bold text-task-text">{profileName}</p><p className="truncate text-[13px] text-task-text-muted">{roleLabel}, {branchName}</p><ProfilePhotoButtons profileId={profileId} /></div>{extra}</div>
          <div className="mt-3 flex flex-wrap gap-2">{onNewTask && !computer ? <button className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-gold px-3 text-sm font-bold text-on-gold hover:brightness-105" onClick={() => { onClose(); onNewTask(); }} type="button"><Plus size={18} />New task</button> : null}{computer ? null : <button className={footButton} onClick={() => onThemeChange(theme === "dark" ? "light" : "dark")} type="button">{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}{theme === "dark" ? "Light mode" : "Dark mode"}</button>}<button className={cn(footButton, "bg-tint-rose text-tint-rose-ink")} onClick={() => void onLogout()} type="button"><LogOut size={18} />Sign out</button></div>
        </footer>
      </section>
      {editing && sidebarOrder?.save ? <SidebarOrderEditor drawerModal items={all.filter((item) => !item.fixed)} onClose={() => showEditor(false)} preference={sidebarOrder} saveOrder={sidebarOrder.save} /> : null}
    </div>
  );
}
