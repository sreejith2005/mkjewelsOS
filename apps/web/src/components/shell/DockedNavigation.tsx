import { groupNavigation, type PageId } from "@jewelos/core";
import { cn } from "@/lib/utils";
import { navItemSelected, type ShellNavItem } from "./ApplicationShell";
import { NavCountBadge } from "./NavCountBadge";

/**
 * The sidebar that stays open beside CRM V2 on a computer or a tablet held sideways (owner design 2026-12-15):
 * the same sections as Open navigation, on the brand's dark surface in either theme.
 */
export function DockedNavigation({ badges, currentPage, items, logoUrl, onNavigate }: {
  badges?: Readonly<Record<string, number>> | undefined; currentPage: PageId; items: readonly ShellNavItem[]; logoUrl: string; onNavigate: (path: string) => void;
}) {
  return (
    <>
      <button aria-label="MK Jewels, go to Home" className="mx-5 my-6 flex min-h-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => onNavigate("/")} type="button">
        <img alt="MK Jewels" className="h-5 w-auto max-w-full object-contain" src={logoUrl} />
      </button>
      <nav aria-label="Sections" className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
        {groupNavigation(items).map((group) => (
          <div aria-label={group.label} className="pt-2" key={group.id} role="group">
            <p aria-hidden className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-soft-grey">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const selected = navItemSelected(item, currentPage);
                return (
                  <li key={item.navKey ?? item.id}>
                    <button aria-current={selected ? "page" : undefined} className={cn(
                      "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold motion-reduce:transition-none",
                      selected ? "bg-gold/20 font-semibold text-white" : "text-champagne hover:bg-gold/10 hover:text-white",
                    )} onClick={() => onNavigate(item.path)} type="button">
                      <item.Icon aria-hidden className={cn("size-[18px] shrink-0", selected ? "text-gold-secondary" : "text-soft-grey")} />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      <NavCountBadge count={badges?.[item.id]} label="open questions for you" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );
}
