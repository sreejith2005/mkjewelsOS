import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRightLeft, ChevronDown, ClipboardList, CopyCheck, Database, Gauge, Gift, LayoutGrid, AlignJustify, PanelLeftClose, Sparkles, Table2, UserPlus, Users, UserX, X,
  type LucideIcon,
} from "lucide-react";
import {
  CRM_ADD_REFERRALS_PATH, CRM_GIFTS_PATH, CRM_HOME_PATH, CRM_NOT_BOUGHT_PATH, CRM_OVERVIEW_PATH, CRM_PURCHASE_SHIFTED_PATH, CRM_WALKIN_PATH,
  CUSTOMER_MASTER_PATH, CUSTOMER_REVIEW_PATH, CUSTOMER_STANDARDS_PATH, CUSTOMER_TABLE_PATH, hasPermission, parseCustomerMasterPath,
  type CrmWorkspaceSection, type PermissionKey,
} from "@jewelos/core";
import { useOptionalAuth } from "@/auth/AuthContext";
import { cn } from "@/lib/utils";
import { compactCount } from "@/features/customers/crmUi";
import { useCrmSectionInfo } from "@/features/customers/CrmSection";

type Item = Readonly<{ id: CrmWorkspaceSection; label: string; href: string; Icon: LucideIcon; permission?: PermissionKey }>;
type SubItem = Readonly<{ id: "home" | "list" | "table" | "standards" | "review"; label: string; href: string; Icon: LucideIcon; badge?: number | null }>;

const ITEMS: readonly Item[] = [
  { id: "dashboard", label: "Dashboard", href: CRM_HOME_PATH, Icon: Gauge },
  { id: "walkin", label: "Client walk-in", href: CRM_WALKIN_PATH, Icon: ClipboardList, permission: "crm.walkin" },
  { id: "purchase_shifted", label: "Purchase shifted", href: CRM_PURCHASE_SHIFTED_PATH, Icon: ArrowRightLeft },
  { id: "not_bought", label: "Not bought", href: CRM_NOT_BOUGHT_PATH, Icon: UserX },
  { id: "referrals", label: "Add referrals", href: CRM_ADD_REFERRALS_PATH, Icon: UserPlus, permission: "crm.referrals" },
  { id: "gifts", label: "Offer gift data", href: CRM_GIFTS_PATH, Icon: Gift, permission: "crm.gift_entries" },
  { id: "database", label: "Client database", href: CUSTOMER_MASTER_PATH, Icon: Database },
];

/** The sections a person may open; every RPC behind them checks again. */
export function useCrmSections(): readonly Item[] {
  const auth = useOptionalAuth();
  const access = auth?.access;
  return ITEMS.filter((item) => !item.permission || (access ? hasPermission(access, item.permission) : false));
}

// Only a layout preference (open or narrow) is kept in the browser, never data.
const STORE_KEY = "jewelos.crm.sidebar";
const HINT_KEY = "jewelos.crm.sidebar.hint";
function readStored(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeStored(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { /* private mode: the choice lasts this visit */ }
}

function go(event: React.MouseEvent, href: string, navigate: (to: string) => void, after?: () => void) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  navigate(href);
  after?.();
}

/**
 * The CRM's own menu (owner request 2026-12-07): one collapsible sidebar in
 * place of the two bars across the top. On a computer it stays on the left of
 * every CRM page, labelled "CRM", and folds to an icon rail with the menu
 * button; the Client database's pages sit under it. On a phone a labelled
 * "CRM menu" bar opens the same list from the left. It is separate from the
 * app menu in the header, and says so the first time it is seen.
 */
export function CrmSidebar({ current, path, navigate, children }: {
  current: CrmWorkspaceSection; path: string; navigate: (to: string) => void; children: ReactNode;
}) {
  const items = useCrmSections();
  const [collapsed, setCollapsed] = useState(() => {
    const stored = readStored(STORE_KEY);
    if (stored) return stored === "collapsed";
    return typeof window.matchMedia === "function" && !window.matchMedia("(min-width: 1280px)").matches;
  });
  const [hint, setHint] = useState(() => readStored(HINT_KEY) !== "seen");
  const [sheet, setSheet] = useState(false);
  const toggle = () => {
    setCollapsed((value) => { writeStored(STORE_KEY, value ? "open" : "collapsed"); return !value; });
    dismissHint();
  };
  const dismissHint = () => { setHint(false); writeStored(HINT_KEY, "seen"); };
  const currentItem = items.find((item) => item.id === current) ?? items[0];

  return (
    <div className="-m-4 min-h-[calc(100dvh-4rem)] sm:-m-6 md:flex">
      {/* Computer: the rail. */}
      <aside aria-label="CRM menu" className={cn(
        "sticky top-16 z-20 hidden h-[calc(100dvh-4rem)] shrink-0 flex-col border-r border-task-border bg-task-bg transition-[width] duration-200 ease-out motion-reduce:transition-none md:flex",
        collapsed ? "w-16" : "w-60",
      )}>
        <div className={cn("flex h-14 shrink-0 items-center gap-2 border-b border-task-border", collapsed ? "justify-center px-2" : "px-3")}>
          <button aria-controls="crm-sidebar-list" aria-expanded={!collapsed} aria-label={collapsed ? "Open the CRM menu" : "Fold the CRM menu"}
            className="grid size-10 shrink-0 place-items-center rounded-lg text-task-text hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
            onClick={toggle} title={collapsed ? "Open the CRM menu" : "Fold the CRM menu"} type="button">
            {collapsed ? <AlignJustify aria-hidden className="h-5 w-5" /> : <PanelLeftClose aria-hidden className="h-5 w-5" />}
          </button>
          {!collapsed ? (
            <span className="min-w-0">
              <span className="block text-sm font-semibold leading-tight text-task-text">CRM</span>
              <span className="block text-[11px] leading-tight text-task-text-muted">Customer workspace</span>
            </span>
          ) : null}
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain py-2" id="crm-sidebar-list">
          <SidebarList collapsed={collapsed} current={current} items={items} navigate={navigate} path={path} />
        </div>
        {hint && !collapsed ? (
          <div className="m-2 rounded-lg border border-gold/40 bg-gold/10 p-3 text-xs text-task-text" role="note">
            <p className="font-semibold">The CRM has its own menu</p>
            <p className="mt-1 text-task-text-muted">Every CRM page is listed here. Fold it with the button at the top; the app menu stays in the header.</p>
            <button className="mt-2 font-semibold text-gold-secondary hover:underline" onClick={dismissHint} type="button">Got it</button>
          </div>
        ) : null}
      </aside>

      <div className="min-w-0 flex-1">
        {/* Phone: a labelled bar that opens the same list. */}
        <div className="border-b border-task-border bg-task-bg px-4 py-2 md:hidden">
          <button aria-expanded={sheet} aria-haspopup="dialog" className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-task-border px-3 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
            onClick={() => { setSheet(true); dismissHint(); }} type="button">
            <AlignJustify aria-hidden className="h-5 w-5 shrink-0 text-task-text" />
            <span className="min-w-0 flex-1 truncate"><span className="text-task-text-muted">CRM menu · </span><span className="font-semibold text-task-text">{currentItem?.label}</span></span>
            <ChevronDown aria-hidden className="h-4 w-4 text-task-text-muted" />
          </button>
        </div>
        <div className="p-4 sm:p-6">{children}</div>
      </div>

      {sheet ? <SidebarSheet onClose={() => setSheet(false)}><SidebarList current={current} items={items} navigate={navigate} onPick={() => setSheet(false)} path={path} /></SidebarSheet> : null}
    </div>
  );
}

function SidebarList({ items, current, path, navigate, collapsed = false, onPick }: {
  items: readonly Item[]; current: CrmWorkspaceSection; path: string; navigate: (to: string) => void; collapsed?: boolean; onPick?: () => void;
}) {
  return (
    <nav aria-label="CRM sections">
      <ul className="space-y-0.5 px-2">
        {items.map(({ id, label, href, Icon }) => {
          const active = id === current;
          return (
            <li key={id}>
              <a aria-current={active && id !== "database" ? "page" : undefined} aria-label={collapsed ? label : undefined} className={cn(
                "group relative flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
                collapsed && "justify-center px-0",
                active ? "bg-gold/10 text-task-text" : "text-task-text-muted hover:bg-task-muted hover:text-task-text",
              )} href={href} onClick={(event) => go(event, href, navigate, onPick)} title={collapsed ? label : undefined}>
                {active ? <span aria-hidden className="absolute inset-y-2 left-0 w-1 rounded-r bg-gold" /> : null}
                <Icon aria-hidden className={cn("h-5 w-5 shrink-0", active && "text-gold-secondary")} />
                {!collapsed ? <span className="truncate">{label}</span> : null}
              </a>
              {id === "database" && active ? <DatabasePages collapsed={collapsed} navigate={navigate} onPick={onPick} path={path} /> : null}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The Client database's own pages; their access is read only while the database is open. */
function DatabasePages({ path, navigate, collapsed, onPick }: { path: string; navigate: (to: string) => void; collapsed: boolean; onPick?: (() => void) | undefined }) {
  const info = useCrmSectionInfo();
  const route = parseCustomerMasterPath(path);
  const view = route?.view === "home" || route?.view === "table" || route?.view === "standards" || route?.view === "review" ? route.view : "list";
  const pages: SubItem[] = [
    { id: "home", label: "Overview", href: CRM_OVERVIEW_PATH, Icon: LayoutGrid },
    { id: "list", label: "Clients", href: CUSTOMER_MASTER_PATH, Icon: Users },
    { id: "table", label: "Table view", href: CUSTOMER_TABLE_PATH, Icon: Table2 },
  ];
  if (info.canClean || view === "standards") pages.push({ id: "standards", label: "Clean up data", href: CUSTOMER_STANDARDS_PATH, Icon: Sparkles });
  if (info.canReview || view === "review") pages.push({ id: "review", label: "Review duplicates", href: CUSTOMER_REVIEW_PATH, Icon: CopyCheck, badge: info.toReview || null });
  return (
    <ul aria-label="Client database pages" className={cn("mt-0.5 space-y-0.5", collapsed ? "" : "ml-4 border-l border-task-border pl-2")}>
      {pages.map(({ id, label, href, Icon, badge }) => {
        const active = id === view;
        return (
          <li key={id}>
            <a aria-current={active ? "page" : undefined} aria-label={collapsed ? label : undefined} className={cn(
              "relative flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
              collapsed && "justify-center px-0",
              active ? "bg-task-muted text-task-text" : "text-task-text-muted hover:bg-task-muted hover:text-task-text",
            )} href={href} onClick={(event) => go(event, href, navigate, onPick)} title={collapsed ? label : undefined}>
              <Icon aria-hidden className={cn(collapsed ? "h-4 w-4" : "h-4 w-4 shrink-0", active && "text-gold-secondary")} />
              {!collapsed ? <span className="min-w-0 flex-1 truncate">{label}</span> : null}
              {badge ? <span className={cn("rounded-full bg-gold px-1.5 text-[10px] font-bold leading-4 text-on-gold", collapsed && "absolute right-1 top-1")}>{compactCount(badge)}</span> : null}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function SidebarSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus?.(); };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[70] md:hidden">
      <div aria-hidden className="absolute inset-0 bg-obsidian/50" onMouseDown={onClose} />
      <div aria-label="CRM menu" aria-modal="true" className="absolute inset-y-0 left-0 flex w-72 max-w-full flex-col bg-task-bg shadow-2xl duration-200 animate-in slide-in-from-left motion-reduce:animate-none" ref={panel} role="dialog">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-task-border px-4 pt-[env(safe-area-inset-top)]">
          <span>
            <span className="block text-sm font-semibold text-task-text">CRM menu</span>
            <span className="block text-[11px] text-task-text-muted">Customer workspace</span>
          </span>
          <button aria-label="Close the CRM menu" className="grid size-11 place-items-center rounded-lg text-task-text hover:bg-task-muted" onClick={onClose} type="button"><X aria-hidden className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain py-2 pb-[env(safe-area-inset-bottom)]">{children}</div>
      </div>
    </div>
  );
}
