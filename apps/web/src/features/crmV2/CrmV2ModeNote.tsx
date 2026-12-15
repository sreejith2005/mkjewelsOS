import { ShieldCheck } from "lucide-react";
import { loadCrmIntegrationMode } from "@jewelos/data/customers/crmIntegration";
import { useOptionalAuth } from "@/auth/AuthContext";
import { useServerRead } from "@/features/crm/CrmShared";

/**
 * For Super Admins only: how CRM V2 relates to the main client database (migration 0560). The mode is
 * changed in Settings > CRM V2 connection; CRM staff see nothing here.
 */
export function CrmV2ModeNote() {
  const superAdmin = useOptionalAuth()?.profile?.user_role === "super_admin";
  const read = useServerRead(async () => (superAdmin ? loadCrmIntegrationMode() : null), [superAdmin]);
  const mode = read.data?.mode;
  if (!superAdmin || !mode) return null;
  return (
    <p className="mb-3 flex items-center gap-1.5 text-xs text-task-text-muted" data-testid="crm-v2-mode-note">
      <ShieldCheck aria-hidden className="h-3.5 w-3.5" />
      {mode === "isolated" ? "ISOLATED MODE — CRM V2 is operating independently." : mode === "linked" ? "LINKED MODE — CRM V2 can look customers up in the main client database." : "UNIFIED MODE"}
    </p>
  );
}
