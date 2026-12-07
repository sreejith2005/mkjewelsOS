import { ArrowRightLeft, ClipboardList, Database, Gauge, Gift, UserPlus, UserX, type LucideIcon } from "lucide-react";
import {
  CRM_GIFTS_PATH, CRM_HOME_PATH, CRM_NOT_BOUGHT_PATH, CRM_PURCHASE_SHIFTED_PATH, CRM_ADD_REFERRALS_PATH, CRM_WALKIN_PATH, CUSTOMER_MASTER_PATH,
  hasPermission, type CrmWorkspaceSection,
} from "@jewelos/core";
import { useOptionalAuth } from "@/auth/AuthContext";
import { cn } from "@/lib/utils";

type Item = Readonly<{ id: CrmWorkspaceSection; label: string; href: string; Icon: LucideIcon; permission?: Parameters<typeof hasPermission>[1] }>;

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

/**
 * The CRM workspace bar (owner brief 2026-12-07): one row of tabs on a
 * computer, scrolling sideways when narrow, and a compact section picker on a
 * phone. The Client database keeps its own bar underneath.
 */
export function CrmWorkspaceNav({ current, navigate }: { current: CrmWorkspaceSection; navigate: (to: string) => void }) {
  const items = useCrmSections();
  const go = (href: string) => navigate(href);
  return (
    <div className="-mx-4 mb-4 border-b border-task-border bg-task-bg px-4 sm:-mx-6 sm:px-6">
      <label className="flex items-center gap-2 py-2 sm:hidden">
        <span className="sr-only">CRM section</span>
        <select aria-label="CRM section" className="field min-h-11 w-full font-semibold" onChange={(event) => go(event.target.value)}
          value={items.find((item) => item.id === current)?.href ?? CRM_HOME_PATH}>
          {items.map((item) => <option key={item.id} value={item.href}>{item.label}</option>)}
        </select>
      </label>
      <nav aria-label="CRM sections" className="scroll-x no-scrollbar hidden sm:block">
        <ul className="flex min-w-max gap-1">
          {items.map(({ id, label, href, Icon }) => {
            const active = id === current;
            return (
              <li key={id}>
                <a aria-current={active ? "page" : undefined} className={cn(
                  "-mb-px flex min-h-12 items-center gap-2 border-b-2 px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
                  active ? "border-gold text-task-text" : "border-transparent text-task-text-muted hover:border-task-border hover:text-task-text",
                )} href={href} onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                  event.preventDefault();
                  if (!active || id === "database") go(href);
                }}>
                  <Icon aria-hidden className={cn("h-[18px] w-[18px] shrink-0", active && "text-gold-secondary")} />
                  <span className="whitespace-nowrap">{label}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
