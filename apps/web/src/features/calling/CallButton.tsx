import { useState } from "react";
import { NotebookPen, Phone } from "lucide-react";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { nativeCallsAvailable } from "./nativeCalls";
import { placeCall } from "./callSession";

/**
 * Call a client from their page. In the JewelOS app the phone dials over its own SIM and the call, its talk time and
 * recording are saved; elsewhere "Log a call" records a call made from another phone (and a phone browser opens its
 * dialler).
 */
export function CallButton({ clientCode, clientName, className, variant = "primary", onError }: {
  clientCode: string; clientName: string | null; className?: string; variant?: "primary" | "secondary";
  onError?: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inApp = nativeCallsAvailable();
  const call = async () => {
    setBusy(true); setError(null);
    try { await placeCall({ clientCode, clientName }); }
    catch (caught) { const message = errorMessage(caught); setError(message); onError?.(message); }
    finally { setBusy(false); }
  };
  return (
    <>
      <Button className={cn(className)} disabled={busy} onClick={() => void call()} type="button" variant={variant}>
        {inApp ? <Phone aria-hidden className="h-4 w-4" /> : <NotebookPen aria-hidden className="h-4 w-4" />}
        {busy ? "Starting…" : inApp ? "Call" : "Log a call"}
      </Button>
      {error && !onError ? <p className="col-span-2 text-xs text-danger" role="alert">{error}</p> : null}
    </>
  );
}
