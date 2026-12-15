import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DIAL_MIN_DIGITS, dialComplete, dialKnown, dialResults, type DialPage, type DialPerson, type DialResult } from "@jewelos/core/walkinDial";
import { dialCrmV2Clients, lookupCrmV2Walkin } from "@jewelos/data/customers/crmV2";
import { errorMessage } from "@/lib/format";

const DIAL_DELAY_MS = 250;

export type WalkinDial = Readonly<{
  results: readonly DialResult[];
  /** The answer on screen is for these digits; false while a newer question is on its way. */
  settled: boolean;
  loading: boolean; error: string | null;
  /** Matches not loaded yet. */
  more: number; loadMore: () => void; loadingMore: boolean;
  retry: () => void;
}>;

/** The whole number: the walk-in lookup, as the search box asks it (with the main database when CRM V2 is linked to it). */
async function exactPage(digits: string, signal: AbortSignal): Promise<DialPage> {
  const { people, phone } = await lookupCrmV2Walkin(digits, signal);
  const found = people.filter((person) => person.phone === (phone ?? `91${digits}`)).map((person): DialPerson => ({
    store: person.store, client_code: person.client_code, name: person.name, phone: person.phone, place: person.city, type: person.type,
    last_contacted_at: person.last_contacted_at, franchise: person.franchise,
  }));
  return { digits, people: found, total: found.length, loaded: found.length };
}

/**
 * Matches for the digits typed so far. A question is sent once typing pauses, the one before it is cancelled,
 * and only the newest answer is shown. Answers are kept while the dialer is open (never stored), so deleting a
 * digit, or adding one to a fully loaded list, asks nothing: people without export rights have 30 searches a minute.
 */
export function useWalkinDial(digits: string): WalkinDial {
  const pages = useRef(new Map<string, DialPage>());
  const [shown, setShown] = useState<DialPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [round, setRound] = useState(0);
  const latest = useRef(0);
  const moreRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = ++latest.current;
    moreRequest.current?.abort();
    setLoadingMore(false); setError(null);
    if (digits.length < DIAL_MIN_DIGITS) { setShown(null); setLoading(false); return; }
    const complete = dialComplete(digits);
    // A whole number is always checked by the server itself before anyone is called new.
    const known = complete ? pages.current.get(digits) ?? null : dialKnown(pages.current, digits);
    if (known) { setShown(known); setLoading(false); return; }
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      (complete ? exactPage(digits, controller.signal) : dialCrmV2Clients(digits, 0, controller.signal))
        .then((page) => { if (request === latest.current) { pages.current.set(digits, page); setShown(page); } })
        .catch((caught: unknown) => { if (request === latest.current) setError(errorMessage(caught)); })
        .finally(() => { if (request === latest.current) setLoading(false); });
    }, DIAL_DELAY_MS);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [digits, round]);
  useEffect(() => () => { latest.current += 1; moreRequest.current?.abort(); }, []);

  const settled = shown?.digits === digits;
  // While a newer answer is on its way, only people who still match stay on screen.
  const results = useMemo(() => shown && digits.startsWith(shown.digits) ? dialResults(shown.people, digits).filter((person) => settled || person.match !== "other")
    : [], [shown, digits, settled]);

  const loadMore = useCallback(() => {
    if (!shown || !settled || loadingMore || shown.loaded >= shown.total) return;
    const request = latest.current;
    const controller = new AbortController();
    moreRequest.current = controller;
    setLoadingMore(true); setError(null);
    dialCrmV2Clients(digits, shown.loaded, controller.signal)
      .then((page) => {
        if (request !== latest.current) return;
        const seen = new Set(shown.people.map((person) => person.client_code));
        const next: DialPage = { ...page, people: [...shown.people, ...page.people.filter((person) => !seen.has(person.client_code))] };
        pages.current.set(digits, next); setShown(next);
      })
      .catch((caught: unknown) => { if (request === latest.current) setError(errorMessage(caught)); })
      .finally(() => { if (request === latest.current) setLoadingMore(false); });
  }, [digits, loadingMore, settled, shown]);
  const retry = useCallback(() => setRound((value) => value + 1), []);

  return { results, settled, loading, error, more: settled && shown ? Math.max(0, shown.total - shown.loaded) : 0, loadMore, loadingMore, retry };
}
