import type { ReactNode } from "react";
import { ArrowRightLeft, ClipboardList, Database, Gauge, Gift, UserPlus, UserX, type LucideIcon } from "lucide-react";
import {
  CRM_ADD_REFERRALS_PATH, CRM_GIFTS_PATH, CRM_HOME_PATH, CRM_NOT_BOUGHT_PATH, CRM_PURCHASE_SHIFTED_PATH, CRM_WALKIN_PATH,
  CUSTOMER_MASTER_PATH, hasPermission, type CrmWorkspaceSection, type PermissionKey,
} from "@jewelos/core";
import { useOptionalAuth } from "@/auth/AuthContext";
import { cn } from "@/lib/utils";

type Item = Readonly<{ id: CrmWorkspaceSection; label: string; href: string; Icon: LucideIcon; permission?: PermissionKey }>;

const ITEMS: readonly Item[] = [
  { id: "dashboard", label: "Dashboard", href: CRM_HOME_PATH, Icon: Gauge },
  { id: "walkin", label: "Client walk-in", href: CRM_WALKIN_PATH, Icon: ClipboardList, permission: "crm.walkin" },
  { id: "purchase_shifted", label: "Purchase shifted", href: CRM_PURCHASE_SHIFTED_PATH, Icon: ArrowRightLeft },
  { id: "not_bought", label: "Not bought", href: CRM_NOT_BOUGHT_PATH, Icon: UserX },
  { id: "referrals", label: "Add referrals", href: CRM_ADD_REFERRALS_PATH, Icon: UserPlus, permission: "crm.referrals" },
  { id: "gifts", label: "Offer gift data", href: CRM_GIFTS_PATH, Icon: Gift, permission: "crm.gift_entries" },
  { id: "database", label: "Client database", href: CUSTOMER_MASTER_PATH, Icon: Database },
  // CRM V2 is its own menu entry since 2026-12-14, with its own bar (CrmV2Layout).
];

/** The sections a person may open; every RPC behind them checks again. */
export function useCrmSections(): readonly Item[] {
  const auth = useOptionalAuth();
  const access = auth?.access;
  return ITEMS.filter((item) => !item.permission || (access ? hasPermission(access, item.permission) : false));
}

export function CrmNavigation({ current, navigate, children }: {
  current: CrmWorkspaceSection; navigate: (to: string) => void; children: ReactNode;
}) {
  const items = useCrmSections();
  return <SectionBar current={current} items={items} label="CRM sections" navigate={navigate}>{children}</SectionBar>;
}

/** A section's own bar of pages above its content: CRM's, and CRM V2's. */
export function SectionBar<T extends string>({ items, current, label, navigate, children }: {
  items: readonly Readonly<{ id: T; label: string; href: string }>[]; current: T; label: string; navigate: (to: string) => void; children: ReactNode;
}) {
  return (
    <div className="-m-4 min-h-[calc(100dvh-4rem)] sm:-m-6">
      <nav aria-label={label} className="border-b border-task-border bg-task-bg px-4 py-2 sm:px-6">
        <ul className="flex flex-wrap gap-x-1 gap-y-1">
          {items.map(({ id, label, href }) => {
            const active = id === current;
            return (
              <li key={id}>
                <a
                  aria-current={active ? (id === "database" ? "location" : "page") : undefined}
                  className={cn(
                    "flex min-h-11 items-center rounded-lg px-2.5 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none sm:px-3.5",
                    active ? "bg-gold/15 text-task-text ring-1 ring-inset ring-gold/50" : "text-task-text-muted hover:bg-task-muted hover:text-task-text",
                  )}
                  href={href}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                    event.preventDefault();
                    navigate(href);
                  }}
                >
                  {label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="p-4 sm:p-6">{children}</div>
    </div>
  );
}
