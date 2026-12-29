import { useCallback, useEffect, useState } from "react";

// Loaded once a CRM V1 page is on screen, so the app's start neither waits for it nor carries it.
const data = () => import("./clientPagesData");
const key = (person: string) => `jewelos.client-pages-note.${person}`;
const seenHere = (person: string) => { try { return window.localStorage.getItem(key(person)) === "1"; } catch { return false; } };

/** The number waiting in Review duplicates, and whether this person has still to be told where the client pages went. */
export function useClientPages({ active, canReview, path, person }: Readonly<{ active: boolean; canReview: boolean; path: string; person: string | undefined }>) {
  const [waiting, setWaiting] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !canReview) { setWaiting(0); return; }
    let live = true;
    // After the page's own reads. The answer is kept for a few minutes, so most pages ask nothing.
    const timer = window.setTimeout(() => { data().then((module) => module.loadWaiting()).then((count) => { if (live) setWaiting(count); }).catch(() => undefined); }, 1200);
    return () => { live = false; window.clearTimeout(timer); };
  }, [active, canReview, path]);
  useEffect(() => {
    if (!active || !person || seenHere(person)) return;
    let live = true;
    // When it cannot be read, nothing is shown this time.
    data().then((module) => module.noteSeen()).then((seen) => {
      if (seen) try { window.localStorage.setItem(key(person), "1"); } catch { /* asked again next time */ }
      else if (live) setNote(person);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [active, person]);
  const told = useCallback(() => {
    if (!person || seenHere(person)) return;
    setNote(null);
    try { window.localStorage.setItem(key(person), "1"); } catch { /* the account keeps it */ }
    data().then((module) => module.markNoteSeen()).catch(() => undefined);
  }, [person]);
  return { waiting, note: note !== null && note === person, told };
}
