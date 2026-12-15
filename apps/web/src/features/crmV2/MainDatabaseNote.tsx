import { Database } from "lucide-react";
import { customerProfilePath } from "@jewelos/core";
import { loadCrmV2MainMatches } from "@jewelos/data/customers/crmV2";
import { loadCrmIntegrationMode } from "@jewelos/data/customers/crmIntegration";
import { useServerRead } from "@/features/crm/CrmShared";

/**
 * CRM V2 keeps its own customers (migration 0535) apart from the main client database until that is cleaned. When
 * the number is also in the main database this says so, read-only: CRM V2 never shows the main record itself. Says
 * nothing while loading, when there is no match, or if the check fails (it is only a hint). Shown only while CRM V2
 * is linked to the main database (migration 0560).
 */
export function MainDatabaseNote({ phone, clientCode, navigate }: { phone?: string | null; clientCode?: string | null; navigate: (to: string) => void }) {
  // Isolated (migration 0560, the default): CRM V2 does not ask the main database at all. The server refuses too.
  const read = useServerRead(async () => {
    if (!phone && !clientCode) return [];
    const { mode } = await loadCrmIntegrationMode();
    return mode === "linked" ? loadCrmV2MainMatches({ phone: phone ?? null, clientCode: clientCode ?? null }) : [];
  }, [phone ?? "", clientCode ?? ""]);
  const matches = read.data ?? [];
  if (!matches.length) return null;
  return (
    <aside aria-label="Also in the main client database" className="rounded-lg border border-task-border bg-task-muted px-3 py-2 text-[13px] text-task-text-muted" data-testid="crm-v2-main-note">
      <p className="flex items-center gap-1.5 font-semibold text-task-text"><Database aria-hidden className="h-3.5 w-3.5" />Also in the main client database</p>
      <ul className="mt-1 space-y-0.5">
        {matches.map((match) => (
          <li key={match.client_code}>
            <button className="font-semibold text-gold-secondary hover:underline" onClick={() => navigate(customerProfilePath(match.client_code))} type="button">{match.client_code}</button>
            {[match.name, match.franchise].filter(Boolean).length ? ` · ${[match.name, match.franchise].filter(Boolean).join(" · ")}` : ""}
          </li>
        ))}
      </ul>
      <p className="mt-1">Kept apart until the main database is cleaned; nothing is copied either way.</p>
    </aside>
  );
}
