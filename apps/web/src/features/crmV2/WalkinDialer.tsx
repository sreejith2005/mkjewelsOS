import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode, type RefObject } from "react";
import { ArrowLeft, CheckCircle2, ChevronRight, ClipboardList, LoaderCircle, UserPlus, X } from "@/components/icons";
import { daysAgoLabel, isMaskedPhone } from "@jewelos/core";
import { DIAL_LENGTH, DIAL_SURE_DIGITS, dialComplete, dialDigits, dialPhoneParts, dialSpaced, dialValidMobile, type DialResult } from "@jewelos/core/walkinDial";
import { Button, Modal, Notice } from "@/components/ui";
import { cn } from "@/lib/utils";
import { ErrorPanel, Pill, type PillTone } from "@/features/customers/crmUi";
import { formatPhone } from "@/features/crm/CrmShared";
import { CrmV2ClientContext } from "./CrmV2ClientContext";
import { useWalkinDial, type WalkinDial } from "./useWalkinDial";
import { SameDayVisits, useWalkinRegister } from "./walkinRegister";
import { useBackLayer } from "@/lib/backStack";
import { KeptOutTag } from "@/features/customers/KeptOutTag";

const TYPE_TONE: Record<DialResult["type"], PillTone> = { Client: "success", "Probable buyer": "gold", Lead: "neutral" };
const facts = (values: readonly (string | null | undefined)[]) => [...new Set(values.filter(Boolean))].join(" · ");

/**
 * New walk-in (owner brief 2026-12-15): a dialer that shows matching clients of the CRM on screen while the mobile is being
 * typed. Choosing one shows who they are and adds the walk-in for them; a whole number nobody has adds a new
 * client with a name. The number is typed on the phone's own number keyboard (owner 2026-12-30; before, the
 * dialog drew its own keys), and the matches fill the room above it.
 */
export function WalkinDialer({ stores, branch, onBranch, origin, navigate, onRegistered, onClose, find, startOnFind = false }: {
  stores: readonly Readonly<{ id: string; name: string }>[]; branch: string; onBranch: (branch: string) => void; origin?: string | null | undefined;
  navigate: (to: string) => void; onRegistered: () => void; onClose: () => void;
  /** The search by name, Client ID or a foreign number, in the same dialog. */
  find?: ReactNode; startOnFind?: boolean;
}) {
  const [finding, setFinding] = useState(startOnFind);
  // Back (browser, phone) returns from the search to the number (lib/backStack).
  useBackLayer(() => setFinding(false), finding);
  const [digits, setDigits] = useState("");
  const [chosen, setChosen] = useState<DialResult | null>(null);
  const [newName, setNewName] = useState("");
  const dial = useWalkinDial(digits);
  const walkin = useWalkinRegister({ branch, origin, navigate, onRegistered });
  const numberRef = useRef<HTMLInputElement>(null);
  const chosenRef = useRef<HTMLElement>(null);
  const complete = dialComplete(digits);
  const exact = complete && dial.settled ? dial.results.filter((person) => person.match === "exact") : [];
  const isNew = complete && dial.settled && !dial.loading && !dial.error && !exact.length;
  const canAddNew = isNew && dialValidMobile(digits);

  const change = (next: string) => { if (next === digits) return; setDigits(next); walkin.reset(); };
  // Correcting a digit in the middle keeps the cursor there: the shown number has a space of its own.
  const caretRef = useRef<number | null>(null);
  const type = ({ target }: ChangeEvent<HTMLInputElement>) => {
    const typed = target.value.replace(/\D/g, "");
    // An 11th key on a whole number changes nothing; a longer paste is read with its country code.
    if (complete && typed.length === DIAL_LENGTH + 1) return;
    const at = target.selectionStart ?? target.value.length;
    const before = target.value.slice(0, at).replace(/\D/g, "").length;
    // Backspace on that space takes the digit before it.
    const next = typed === digits && target.value.length < dialSpaced(digits).length ? digits.slice(0, before - 1) + digits.slice(before) : dialDigits(target.value);
    caretRef.current = at < target.value.length ? before - (next.length < typed.length && typed === digits ? 1 : 0) : null;
    change(next);
  };
  useLayoutEffect(() => {
    const before = caretRef.current;
    caretRef.current = null;
    if (before === null || !numberRef.current) return;
    const at = before > 5 ? before + 1 : before;
    numberRef.current.setSelectionRange(at, at);
  }, [digits]);
  const choose = (person: DialResult | null) => { setChosen(person); walkin.reset(); };
  // The chosen client takes the focus, not the button: a held Enter must not add the walk-in too.
  useEffect(() => { if (chosen) chosenRef.current?.focus(); else numberRef.current?.focus(); }, [chosen, finding]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (walkin.busy || walkin.pending) return;
    if (chosen) { if (chosen.name && chosen.phone) void walkin.register("chosen", chosen.name, chosen.phone, null, chosen.client_code); }
    else if (exact.length === 1) choose(exact[0]!);
    else if (canAddNew) void walkin.register("new", newName, digits);
  };
  const ready = !walkin.pending && (chosen ? !!chosen.name && !!chosen.phone : exact.length === 1 || (canAddNew && !!newName.trim()));

  if (finding && find) return (
    <Modal fitted onClose={onClose} title="Create New Walk-in" tone="light" wide>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-1 sm:h-[26rem] sm:flex-none sm:shrink">
        <Button className="-ml-3 mb-2" onClick={() => setFinding(false)} type="button" variant="ghost"><ArrowLeft aria-hidden className="h-4 w-4" />Back to the number</Button>
        {find}
      </div>
    </Modal>
  );
  return (
    <Modal fitted onClose={onClose} title="Create New Walk-in" tone="light" wide>
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
        {walkin.pending ? <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain"><SameDayVisits navigate={navigate} walkin={walkin} /></div>
          : chosen ? <ChosenClient focusRef={chosenRef} onBack={() => choose(null)} person={chosen} />
          : (
            <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(4rem,1fr)] gap-y-3 [@media(max-height:600px)]:gap-y-2 sm:h-[26rem] sm:flex-none sm:shrink">
              <div className="relative">
                <span aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-task-text-muted">+91</span>
                <input aria-describedby="walkin-dial-status" aria-label="Mobile number" autoComplete="off" className="field min-h-14 [@media(max-height:480px)]:min-h-11 pl-14 pr-14 text-2xl font-semibold tabular-nums tracking-wide sm:text-[1.35rem]" data-autofocus
                  enterKeyHint="go" inputMode="tel" onChange={type} ref={numberRef} type="text" value={dialSpaced(digits)} />
                {dial.loading ? <LoaderCircle aria-hidden className="absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 animate-spin text-gold-secondary motion-reduce:animate-none" />
                  : digits ? <button aria-label="Clear" className="absolute right-1 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-task-text-muted hover:text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={() => { change(""); numberRef.current?.focus(); }}
                      onPointerDown={(event) => event.preventDefault()} type="button"><X aria-hidden className="h-5 w-5" /></button> : null}
              </div>
              <div className="min-h-0 overflow-y-auto overscroll-contain rounded-xl border border-task-border" data-testid="walkin-dial-results">
                <Matches dial={dial} digits={digits} isNew={isNew} newName={newName} onChoose={choose} onFind={find ? () => setFinding(true) : undefined} onNewName={setNewName} />
              </div>
            </div>
          )}

        <div className="mt-3 shrink-0 space-y-2 border-t border-task-border pt-3 [@media(max-height:480px)]:mt-2 [@media(max-height:480px)]:pt-2">
          {origin ? <p className="text-xs text-task-text-muted">Linked to the earlier Purchase shifted visit.</p> : null}
          {walkin.error ? <Notice tone="danger"><span role="alert">{walkin.error}</span></Notice> : null}
          <div className="flex items-center gap-2 sm:justify-end">
            {stores.length > 1 ? (
              <select aria-label="Store" className="field min-h-12 min-w-0 flex-1 sm:max-w-56" onChange={(event) => onBranch(event.target.value)} value={branch}>
                {stores.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            ) : null}
            <Button className="min-h-12 flex-[1.4] sm:min-w-44 sm:flex-none" disabled={!ready || !!walkin.busy} type="submit">
              {chosen || canAddNew ? <><ClipboardList aria-hidden className="h-4 w-4" />{walkin.busy ? "Adding…" : "Add walk-in"}</> : "Continue"}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function Matches({ dial, digits, isNew, newName, onNewName, onChoose, onFind }: {
  dial: WalkinDial; digits: string; isNew: boolean; newName: string; onNewName: (name: string) => void; onChoose: (person: DialResult) => void; onFind?: (() => void) | undefined;
}) {
  const { results, settled, loading, error, more } = dial;
  const severalFranchises = new Set(results.map((person) => person.franchise)).size > 1;
  const status = !digits ? "Enter the mobile number to find or add a client."
    : results.length ? `${more ? `${results.length} of ${results.length + more}` : results.length} matching client${results.length + more === 1 ? "" : "s"}`
    : loading || !settled ? error ? "" : "Looking for matching clients…"
    : isNew ? "" : digits.length < DIAL_SURE_DIGITS ? "Keep typing the number." : `No client's number starts with ${dialSpaced(digits)}. Keep typing.`;
  return (
    <div aria-busy={loading}>
      <p aria-live="polite" className={cn("text-task-text-muted", results.length ? "sticky top-0 z-10 border-b border-task-border bg-task-bg px-3 py-1.5 text-xs font-semibold" : status ? "px-3 py-4 text-center text-sm" : "sr-only")} id="walkin-dial-status">{status}</p>
      {!digits && onFind ? <p className="-mt-3 pb-2 text-center"><Button className="min-h-9 text-gold-secondary" onClick={onFind} type="button" variant="ghost">Search by name or client ID</Button></p> : null}
      {error ? <div className="p-2"><ErrorPanel message={error} onRetry={dial.retry} /></div> : null}
      {results.length ? (
        <ul aria-label="Matching clients" className="divide-y divide-task-border">
          {results.map((person) => <li key={person.client_code}><MatchRow digits={digits} onChoose={() => onChoose(person)} person={person} withFranchise={severalFranchises} /></li>)}
        </ul>
      ) : null}
      {more ? <div className="p-2 text-center"><Button className="min-h-10" disabled={dial.loadingMore} onClick={dial.loadMore} type="button" variant="ghost">{dial.loadingMore ? "Loading…" : "Show more"}</Button></div> : null}
      {isNew ? dialValidMobile(digits) ? (
        <div className="p-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-task-text"><UserPlus aria-hidden className="h-4 w-4 text-gold-secondary" />New client</p>
          <p className="mt-0.5 text-sm text-task-text-muted">No client has {dialSpaced(digits)} yet. Type their name to add them.</p>
          <input aria-label="Client name" autoComplete="off" className="field mt-2" maxLength={120} onChange={(event) => onNewName(event.target.value)} placeholder="Client name" value={newName} />
        </div>
      ) : <p className="px-3 py-4 text-center text-sm text-danger" role="alert">Check the number. An Indian mobile starts with 6, 7, 8 or 9.</p> : null}
    </div>
  );
}

function MatchRow({ person, digits, withFranchise, onChoose }: { person: DialResult; digits: string; withFranchise: boolean; onChoose: () => void }) {
  const parts = dialPhoneParts(person.phone, digits);
  const exact = person.match === "exact";
  return (
    <button className={cn("flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold", exact && "bg-gold/10")}
      onClick={onChoose} type="button">
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold text-task-text">{person.name ?? "No name"}</span>
          <Pill className="shrink-0" tone={TYPE_TONE[person.type]}>{person.type}</Pill>
          {exact ? <Pill className="shrink-0" icon={<CheckCircle2 />} tone="gold">Exact match</Pill> : null}
          <KeptOutTag className="min-w-0" code={person.client_code} />
        </span>
        <span className="block text-sm tabular-nums text-task-text-muted">
          {parts ? <><strong className="font-semibold text-task-text">{parts.typed}</strong>{parts.rest}</> : formatPhone(person.phone)}
          {person.match === "other" ? <span className="text-xs"> · matches another number of theirs</span> : null}
        </span>
        <span className="block truncate text-xs text-task-text-muted">{facts([person.client_code, person.place, withFranchise ? person.franchise : null])}</span>
      </span>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-task-text-muted" />
    </button>
  );
}

/** Who was chosen, before their walk-in is added: the number and type at once, their history from Client 360 as it arrives. */
function ChosenClient({ person, onBack, focusRef }: { person: DialResult; onBack: () => void; focusRef: RefObject<HTMLElement> }) {
  const last = daysAgoLabel(person.last_contacted_at);
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
      <Button className="-ml-3" onClick={onBack} type="button" variant="ghost"><ArrowLeft aria-hidden className="h-4 w-4" />Back to the number</Button>
      <section aria-label="Chosen client" className="rounded-xl border border-gold/40 bg-gold/5 px-4 py-3 outline-none" ref={focusRef} tabIndex={-1}>
        <p className="flex flex-wrap items-center gap-2">
          <Pill icon={<CheckCircle2 />} tone="success">Existing client</Pill>
          <Pill tone={TYPE_TONE[person.type]}>{person.type}</Pill><KeptOutTag code={person.client_code} />
        </p>
        <h3 className="mt-2 break-words text-lg font-extrabold tracking-[-0.02em] text-task-text">{person.name ?? "No name"}</h3>
        <p className="text-sm tabular-nums text-task-text">{person.phone ? formatPhone(person.phone) : "No mobile number"}{isMaskedPhone(person.phone) ? <span className="text-task-text-muted"> (hidden number)</span> : null}</p>
        <p className="text-sm text-task-text-muted">{facts([person.client_code, person.place, person.franchise, last ? `Last contact ${last.toLowerCase()}` : null])}</p>
      </section>
      {!person.name || !person.phone ? <Notice tone="danger">This client has no {person.name ? "mobile number" : "name"} saved. Add it on their Client 360 first.</Notice> : null}
      <CrmV2ClientContext clientCode={person.client_code} />
    </div>
  );
}
