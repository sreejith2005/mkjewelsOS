import { useState } from "react";
import { MessageCircle, PhoneCall, Send } from "@/components/icons";
import { thankYouMessage, whatsAppLink } from "@jewelos/core";
import { logWhatsAppMessage } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { openOutside, placeCall } from "./callSession";

/**
 * WhatsApp from JewelOS (migration 0590). "WhatsApp call" opens WhatsApp on the client's number and the after-call
 * sheet waits for the person (talk time is not known: WhatsApp keeps it). "WhatsApp message" writes a message (a
 * thank-you to start), records it on the client's Timeline, and opens WhatsApp with it ready to send.
 */
export function WhatsAppCallButton({ clientCode, clientName, listItemId, fromQueue, className, onError }: {
  clientCode: string; clientName: string | null; listItemId?: string | null; fromQueue?: boolean; className?: string; onError?: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const call = async () => {
    setBusy(true);
    try { await placeCall({ clientCode, clientName, listItemId: listItemId ?? null, fromQueue: !!fromQueue, channel: "whatsapp" }); }
    catch (caught) { onError?.(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <Button className={cn("min-h-11", className)} disabled={busy} onClick={() => void call()} type="button" variant="secondary">
      <PhoneCall aria-hidden className="h-4 w-4" />{busy ? "Opening…" : "WhatsApp call"}
    </Button>
  );
}

export function WhatsAppMessage({ clientCode, clientName, offer, callId, className, startOpen = false }: {
  clientCode: string; clientName: string | null; offer?: string | null; callId?: string | null; className?: string; startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const [text, setText] = useState(() => thankYouMessage(clientName, offer ?? null));
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    if (!text.trim()) { setError("Write the message."); return; }
    setBusy(true); setError(null);
    try {
      const { dial } = await logWhatsAppMessage(clientCode, text, callId ?? null);
      setSent(true);
      openOutside(whatsAppLink(dial, text));
    } catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  if (!open) {
    return (
      <Button className={cn("min-h-11", className)} onClick={() => setOpen(true)} type="button" variant="ghost">
        <MessageCircle aria-hidden className="h-4 w-4" />WhatsApp message
      </Button>
    );
  }
  return (
    <div className={cn("w-full space-y-2 rounded-lg border border-task-border p-3", className)}>
      <label className="block"><span className="label">WhatsApp message</span>
        <textarea className="field min-h-20" maxLength={1000} onChange={(event) => { setText(event.target.value); setSent(false); }} value={text} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void send()} type="button" variant="secondary"><Send aria-hidden className="h-4 w-4" />{busy ? "Opening…" : "Send on WhatsApp"}</Button>
        <Button className="min-h-11 sm:min-h-9" onClick={() => setOpen(false)} type="button" variant="ghost">Close</Button>
        {sent ? <span className="text-xs text-task-text-muted" role="status">Saved on the Timeline</span> : null}
      </div>
      {error ? <p className="text-xs text-danger" role="alert">{error}</p> : null}
    </div>
  );
}
