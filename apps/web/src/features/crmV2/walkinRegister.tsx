import { useCallback, useState } from "react";
import { toast } from "sonner";
import { crmStoreVisitPath, currentCrmStore, isMaskedPhone } from "@jewelos/core";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { formatDateTime } from "@/features/customers/format";
import { registerCrmWalkin, requestKey, type CrmRegisterResult } from "@/features/crm/api";

/** The 10-digit Indian number the walk-in register takes, from a typed or stored one. */
function registerPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
}

type Pending = Readonly<{ name: string; phone: string; clientCode: string | null; result: Extract<CrmRegisterResult, { result: "needs_confirmation" | "confirmation_expired" }> }>;

export type WalkinRegister = Readonly<{
  busy: string | null; error: string | null; pending: Pending | null;
  register: (key: string, name: string, phone: string, confirmationKey?: string | null, clientCode?: string | null) => Promise<void>;
  /** Forget the last error and the same-day question, when what is typed or chosen changes. */
  reset: () => void;
}>;

/**
 * Adding a walk-in, for the search box and the New walk-in dialer alike: the audited register (0513, CRM V2
 * store since 0535), the question before a second visit on the same day, then the visit's form.
 */
export function useWalkinRegister({ branch, origin, navigate, onRegistered }: {
  branch: string; origin?: string | null | undefined; navigate: (to: string) => void; onRegistered: () => void;
}): WalkinRegister {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const reset = useCallback(() => { setPending(null); setError(null); }, []);

  // A person found in the lookup may show a masked number (0557): the server reads the real one from their Client ID.
  const register = async (key: string, name: string, phone: string, confirmationKey: string | null = null, clientCode: string | null = null) => {
    const masked = isMaskedPhone(phone) && !!clientCode;
    if (!name.trim()) { setError("Type the client's name."); return; }
    if (!masked && registerPhone(phone).length < 10) { setError("Type the client's full mobile number."); return; }
    const store = currentCrmStore();
    setBusy(key); setError(null);
    try {
      const result = await registerCrmWalkin({
        branch_id: branch, client_name: name.trim(), phone: masked ? phone : registerPhone(phone), idempotency_key: requestKey(), confirmation_key: confirmationKey,
        ...(masked ? { client_code: clientCode } : {}),
        ...(origin ? { origin_interaction_id: origin } : {}),
      });
      if (result.result === "registered") {
        onRegistered();
        toast.success(`${result.entry.client_name} added${result.entry.assigned_name ? ` for ${result.entry.assigned_name}` : ""}.`);
        navigate(crmStoreVisitPath(store, result.entry.id));
      } else {
        setPending({ name, phone, clientCode, result });
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, pending, register, reset };
}

/** The client is already in today's walk-ins: open that visit, or add a separate one. */
export function SameDayVisits({ walkin, navigate }: { walkin: WalkinRegister; navigate: (to: string) => void }) {
  const { busy, pending, register, reset } = walkin;
  if (!pending) return null;
  return (
    <div className="rounded-xl border border-warning/45 bg-warning/10 p-4">
      <p className="font-semibold text-task-text">{pending.result.result === "confirmation_expired" ? "Check again: " : ""}{pending.name} is already in today's walk-ins</p>
      <ul className="mt-2 divide-y divide-task-border text-sm">
        {pending.result.entries.map((item) => (
          <li className="flex flex-wrap items-center justify-between gap-2 py-2" key={item.id}>
            <span className="min-w-0 text-task-text">{item.branch} · {item.assigned_name ?? "Unassigned"} · {formatDateTime(item.registered_at)}</span>
            {item.status === "pending" || item.status === "completed"
              ? <Button className="min-h-9" onClick={() => navigate(crmStoreVisitPath(currentCrmStore(), item.id))} type="button" variant="secondary">Open</Button> : null}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button className="min-h-10" disabled={!!busy || !pending.result.confirmation_key} onClick={() => void register("again", pending.name, pending.phone, pending.result.confirmation_key, pending.clientCode)} type="button">
          {busy === "again" ? "Adding…" : "Add a separate visit"}
        </Button>
        <Button className="min-h-10" disabled={!!busy} onClick={reset} type="button" variant="ghost">Cancel</Button>
      </div>
    </div>
  );
}
