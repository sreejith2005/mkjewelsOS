import type { ReactNode } from "react";
import { AlertTriangle } from "@/components/icons";
import { consentRefusals, type CustomerVerification } from "@jewelos/core";
import type { CrmV2Client360, CrmV2Consent } from "@jewelos/data/customers/crmV2";
import type { CustomerClientPage } from "@/features/customers/api";
import { recordFact } from "@/features/customers/profileModel";

export type AttentionPart = "consent" | "verification" | "channels";
type Line = Readonly<{ key: string; text: string; part?: AttentionPart; retry?: () => void }>;

/** What the closed parts at the bottom of the page would otherwise hide: refusals and numbers that are not sure. */
export function attentionLines({ data, consent, consentError, onRetryConsent, record, verification }: {
  data: CrmV2Client360; consent: CrmV2Consent | null; consentError: string | null; onRetryConsent: () => void; record: CustomerClientPage | null; verification: CustomerVerification | null;
}): readonly Line[] {
  const { client } = data;
  const lines: Line[] = [];
  const forbidden = client.archive_reason === "do_not_contact" || consent?.do_not_contact === true;
  // A CRM V1 client's own notices say these with their date (RecordNotices).
  if (!record && forbidden) lines.push({ key: "dnc", text: "Do not contact this customer." });
  else if (!record && client.do_not_call) lines.push({ key: "dncall", text: "Do not call this customer." });
  else if (record && forbidden && record.archive_reason !== "do_not_contact") lines.push({ key: "dnc", text: "Do not contact this customer." });
  if (!forbidden && consent) for (const text of consentRefusals(consent.statuses)) lines.push({ key: `consent:${text}`, text, part: "consent" });
  if (consentError && !consent) lines.push({ key: "consent-error", text: "It could not be read whether they refused marketing. Do not send offers until it is.", retry: onRetryConsent });
  const wish = record ? recordFact(record, "marketing_message").value : null;
  if (!forbidden && wish && /^(no\b|not interested|stop|never|don'?t|do not)/i.test(wish.trim())) lines.push({ key: "wish", text: "Does not want marketing messages.", part: "channels" });
  if (verification?.status === "needs_check") lines.push({ key: "check", text: "Number needs checking.", part: "verification" });
  if (verification?.status === "wrong_number" || verification?.phones.some((item) => item.outcome === "wrong_number")) lines.push({ key: "wrong", text: "A number was found wrong.", part: "verification" });
  return lines;
}

export function ClientAttention({ lines, onShow }: { lines: readonly Line[]; onShow: (part: AttentionPart) => void }): ReactNode {
  if (!lines.length) return null;
  return (
    <ul aria-label="Needs attention" className="space-y-2" data-testid="client-attention">
      {lines.map((line) => (
        <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-tint-rose px-4 py-2.5 text-[1.0625rem] font-semibold leading-6 text-tint-rose-ink" key={line.key} role={line.retry ? "alert" : undefined}>
          <AlertTriangle aria-hidden className="size-5 shrink-0" /><span className="min-w-0 flex-1">{line.text}</span>
          {line.retry ? <button className="min-h-11 underline underline-offset-2" onClick={line.retry} type="button">Retry</button>
            : line.part ? <button aria-label={`See more: ${line.text}`} className="min-h-11 underline underline-offset-2" onClick={() => onShow(line.part!)} type="button">See</button> : null}
        </li>
      ))}
    </ul>
  );
}
