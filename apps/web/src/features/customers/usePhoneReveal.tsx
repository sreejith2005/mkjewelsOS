import { useCallback, useEffect, useRef, useState } from "react";
import { Eye } from "lucide-react";
import { isMaskedPhone } from "@jewelos/core";
import { revealCustomerPhones } from "@jewelos/data/customers/api";
import { Button } from "@/components/ui";

type Phone = Readonly<{ phone: string; kind: string }>;

/**
 * Masked numbers (migration 0557): staff without full-number access see ••••••1234. Show number
 * asks the server for the full numbers, which it records and counts; they are shown for the
 * seconds the server gives (30) and then hidden again. Nothing is kept in storage.
 */
export function usePhoneReveal(clientCode: string | null | undefined, phones: readonly Phone[]) {
  const masked = phones.some((item) => isMaskedPhone(item.phone));
  const [revealed, setRevealed] = useState<readonly Phone[] | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const timer = useRef<number | null>(null);

  const hide = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    setRevealed(null);
    setSecondsLeft(0);
  }, []);

  // Another customer, or leaving the page, hides the numbers.
  useEffect(() => hide, [clientCode, hide]);

  const reveal = useCallback(async () => {
    if (!clientCode || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await revealCustomerPhones(clientCode);
      setRevealed(result.phones);
      setLeft(result.left);
      setSecondsLeft(result.seconds);
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = window.setInterval(() => {
        setSecondsLeft((seconds) => {
          if (seconds > 1) return seconds - 1;
          if (timer.current !== null) window.clearInterval(timer.current);
          timer.current = null;
          setRevealed(null);
          return 0;
        });
      }, 1000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The number could not be shown.");
    } finally {
      setBusy(false);
    }
  }, [busy, clientCode]);

  return { masked, phones: revealed ?? phones, revealed: revealed !== null, secondsLeft, left, busy, error, reveal, hide };
}

export type PhoneReveal = ReturnType<typeof usePhoneReveal>;

/** The Show number button, its countdown and its message; nothing when the numbers are not masked. */
export function PhoneRevealControl({ reveal, canReveal }: Readonly<{ reveal: PhoneReveal; canReveal: boolean }>) {
  if (!reveal.masked) return null;
  if (reveal.revealed) {
    return (
      <span className="inline-flex min-h-10 items-center gap-2 text-xs text-task-text-muted" role="status">
        Shown for {reveal.secondsLeft}s{reveal.left !== null ? ` · ${reveal.left} left today` : ""}
        <button className="font-semibold text-task-text underline-offset-2 hover:underline" onClick={reveal.hide} type="button">Hide</button>
      </span>
    );
  }
  if (!canReveal) return <span className="text-xs text-task-text-muted">Numbers show their last 4 digits.</span>;
  return (
    <span className="inline-flex flex-col gap-1">
      <Button className="min-h-11 sm:min-h-10" disabled={reveal.busy} onClick={() => void reveal.reveal()} variant="secondary">
        <Eye aria-hidden className="h-4 w-4" />{reveal.busy ? "Showing…" : "Show number"}
      </Button>
      {reveal.error ? <span className="text-xs text-danger" role="alert">{reveal.error}</span> : null}
    </span>
  );
}
