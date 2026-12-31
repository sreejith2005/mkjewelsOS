import { useEffect, useState, type ReactNode } from "react";
import { MessageCircle, PhoneCall, PhoneIncoming, X } from "@/components/icons";
import { crmCustomerPath } from "@jewelos/core";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { formatDate } from "@/features/customers/format";
import { AfterCallSheet } from "./AfterCallSheet";
import { CallSetupPrompt } from "./CallSetup";
import { EndedCall, type AskedCall } from "./EndedCall";
import { nativeCallsVersion, onPhoneReturn, sendNativeCalls } from "./nativeCalls";
import { OfficeSimSheet } from "./OfficeSimSheet";
import { NoOfficePhoneNotice, useOfficeSims, usePhoneHistory } from "./phoneHistory";
import { answerWhatsAppCheck, cancelCountdown, dismissRinging, leaveFormsToCard, placeCall, startCallSync, useCallSession, type WhatsAppAnswer } from "./callSession";
import { KeptOutTag } from "@/features/customers/KeptOutTag";

/** The first app that shows "Add interaction" after every call on the office SIM (owner 2026-12-31). */
const CARD_APP_VERSION = 9;

/**
 * Calling on every page (migration 0588): hands the phone's ended calls to the server, opens the after-call sheet
 * when a call ends, counts down before a calling list dials the next client, and names a client who is calling.
 * "Allow call logging" and caller names only for people whose phone history is taken (calls.phone_history, 0615)
 * and who have an office phone in Users (0616); a person chosen without one is told so instead. `canCall` false (0657):
 * the phone's calls are taken, but the person does not call from JewelOS, so no form is asked for. By official number (0665)
 * the phone's SIMs come first: which one is official is asked when the SIM does not say, and a phone without one is left alone.
 */
export function CallingHost({ canCall = true, canV2, navigate, phoneHistory, person = null, onSignOut }: { canCall?: boolean; canV2: boolean; navigate: (to: string) => void; phoneHistory: boolean; person?: string | null; onSignOut?: () => void }) {
  const session = useCallSession();
  const [asked, setAsked] = useState<AskedCall | null>(null);
  const history = usePhoneHistory(phoneHistory, person);
  const reading = history?.status === "on";
  const byNumber = reading && !!history.byNumber;
  const office = useOfficeSims(byNumber, person);
  const sims = byNumber ? office.sims : null;
  const known = history !== null && (!byNumber || sims !== null);
  useEffect(() => (known ? startCallSync({ canV2, phoneHistory: reading, ...(canCall ? {} : { canCall }), ...(sims ? { sims } : {}) }) : undefined), [known, canCall, canV2, reading, sims]);
  const officePhone = reading && (!byNumber || (!!sims && Object.values(sims).includes(true)));
  // App 9: "Add interaction" comes over any screen after every call on the office SIM, for people who fill it in.
  const cardForms = officePhone && byNumber && canCall;
  useEffect(() => {
    if (!known || nativeCallsVersion() < CARD_APP_VERSION) return;
    let alive = true;
    const say = () => { sendNativeCalls<{ on?: boolean; shows?: boolean; open?: { at?: unknown; number?: unknown } | null }>("calls.form", { on: cardForms }).then((reply) => {
      if (!alive) return;
      leaveFormsToCard(reply.on === true && reply.shows === true);
      // Pressed on the phone: this opened JewelOS.
      if (canCall && typeof reply.open?.at === "number") setAsked({ at: reply.open.at, number: typeof reply.open.number === "string" ? reply.open.number : null });
    }, () => undefined); };
    say();
    // The pop-up may have been allowed, or taken away, in Android's settings meanwhile.
    const stop = onPhoneReturn(say);
    return () => { alive = false; stop(); leaveFormsToCard(false); };
  }, [known, cardForms]);
  const noOffice = history?.status === "no_office_number" || history?.status === "same_as_personal" ? history.status : null;
  return (
    <>
      {session.whatsapp && !session.sheet ? <WhatsAppCheckBar /> : null}
      {session.countdown ? <Countdown /> : null}
      {session.ringing?.caller ? <CallerBanner navigate={navigate} /> : null}
      {session.sheet && session.inline ? null : session.sheet ? <AfterCallSheet key={session.sheet.callId} target={session.sheet} /> : asked && person ? <EndedCall asked={asked} key={asked.at} onClose={() => setAsked(null)} person={person} /> : officePhone ? <CallSetupPrompt officeNumber={history.officeNumber} onSignOut={onSignOut} person={person} /> : byNumber && (office.ask || office.error) ? <OfficeSimSheet office={office} onSignOut={onSignOut} /> : noOffice ? <NoOfficePhoneNotice status={noOffice} /> : null}
    </>
  );
}

function Bar({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div aria-label={label} className="fixed inset-x-2 top-[calc(0.5rem+env(safe-area-inset-top))] z-40 mx-auto flex max-w-xl items-center gap-2 rounded-xl border border-task-border bg-task-bg px-3 py-2 text-sm text-task-text shadow-2xl" role="status">
      {children}
    </div>
  );
}

/** After WhatsApp was opened (migration 0592): a call, a message, or neither. Only a call opens the sheet. */
function WhatsAppCheckBar() {
  const { whatsapp } = useCallSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!whatsapp) return null;
  const name = whatsapp.clientName ?? whatsapp.clientCode;
  const answer = async (value: WhatsAppAnswer) => {
    setBusy(true); setError(null);
    try { await answerWhatsAppCheck(value); }
    catch (caught) { setError(errorMessage(caught)); }
    finally { setBusy(false); }
  };
  return (
    <Bar label="WhatsApp">
      <MessageCircle aria-hidden className="h-4 w-4 shrink-0 text-gold-secondary" />
      <span className="min-w-0 flex-1">
        <span className="block truncate">Did you call {name} on WhatsApp?</span>
        {error ? <span className="block text-xs text-danger" role="alert">{error}</span> : null}
      </span>
      <Button className="min-h-11 px-3 text-xs sm:min-h-9" disabled={busy} onClick={() => void answer("called")} type="button">Called</Button>
      <Button className="min-h-11 px-2 text-xs sm:min-h-9" disabled={busy} onClick={() => void answer("messaged")} type="button" variant="secondary">Messaged</Button>
      <Button className="min-h-11 px-2 text-xs sm:min-h-9" disabled={busy} onClick={() => void answer("neither")} type="button" variant="ghost">Neither</Button>
    </Bar>
  );
}

function Countdown() {
  const { countdown } = useCallSession();
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  const left = countdown ? Math.max(0, Math.ceil((countdown.endsAt - now) / 1000)) : 0;
  const call = async () => {
    if (!countdown) return;
    const { item } = countdown;
    try { await placeCall({ clientCode: item.client.code, clientName: item.client.name, listItemId: item.id, fromQueue: true }); }
    catch (caught) { setError(errorMessage(caught)); cancelCountdown(); }
  };
  useEffect(() => { if (countdown && left === 0) void call(); }, [left, countdown]);
  if (!countdown) return error ? <Bar label="Next call"><span className="flex-1 text-danger">{error}</span><Button aria-label="Close" className="size-11 p-0" onClick={() => setError(null)} type="button" variant="ghost"><X aria-hidden className="h-4 w-4" /></Button></Bar> : null;
  return (
    <Bar label="Next call">
      <PhoneCall aria-hidden className="h-4 w-4 shrink-0 text-gold-secondary" />
      <span className="min-w-0 flex-1 truncate">Calling {countdown.item.client.name ?? countdown.item.client.code} in {left} s</span>
      <Button className="min-h-11 px-2 text-xs sm:min-h-9" onClick={cancelCountdown} type="button" variant="ghost">Stop</Button>
      <Button className="min-h-11 px-3 text-xs sm:min-h-9" onClick={() => void call()} type="button">Call now</Button>
    </Bar>
  );
}

function CallerBanner({ navigate }: { navigate: (to: string) => void }) {
  const { ringing } = useCallSession();
  const caller = ringing?.caller;
  if (!caller) return null;
  const last = caller.last_contact;
  return (
    <Bar label="Incoming call">
      <PhoneIncoming aria-hidden className="h-4 w-4 shrink-0 text-gold-secondary" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{caller.client.name ?? caller.client.code} · {caller.client.code}<KeptOutTag className="ml-1.5" code={caller.client.code} /></span>
        <span className="block truncate text-xs text-task-text-muted">
          {[caller.client.city, last ? `Last contact ${formatDate(last.occurred_at)}${last.outcome ? `: ${last.outcome}` : ""}` : null,
            caller.open_follow_up ? `Follow-up due ${formatDate(caller.open_follow_up.due_at)}` : null].filter(Boolean).join(" · ")}
        </span>
      </span>
      <Button className="min-h-11 px-2 text-xs sm:min-h-9" onClick={() => { navigate(crmCustomerPath(caller.client.code)); dismissRinging(); }} type="button" variant="ghost">Open 360</Button>
      <Button aria-label="Close" className="size-11 shrink-0 p-0" onClick={dismissRinging} type="button" variant="ghost"><X aria-hidden className="h-4 w-4" /></Button>
    </Bar>
  );
}
