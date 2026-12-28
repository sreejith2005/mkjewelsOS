import { useEffect, useState } from "react";
import { onCrmSessionReset } from "./crmSessionReset";

const FRESH_MS = 120_000;
type Names = readonly (string | null)[];
const known = new Map<string, { at: number; names: Names }>();
const waiting = new Map<string, ((names: Names) => void)[]>();
const shown = new Set<() => void>();
let timer: number | undefined;
onCrmSessionReset(() => known.clear());
/** After someone was added to or removed from a saved filter. */
export function forgetKeptOutTags(): void { known.clear(); for (const again of shown) again(); }

function flush() {
  timer = undefined;
  const codes = [...waiting.keys()].slice(0, 200);
  const asked = new Map(codes.map((code) => [code, waiting.get(code)!]));
  for (const code of codes) waiting.delete(code);
  if (waiting.size) timer = window.setTimeout(flush, 0);
  // One read for every client on the screen. A screen works without the tags.
  import("./api").then((api) => api.loadCustomerKeptOutTags(codes)).then((tags) => {
    for (const [code, tell] of asked) { const names = tags[code] ?? []; known.set(code, { at: Date.now(), names }); for (const each of tell) each(names); }
  }).catch(() => undefined);
}

/** A client kept out of All clients is still found everywhere: this says which saved filter keeps them out (0653). */
export function KeptOutTag({ code, className = "" }: { code: string | null | undefined; className?: string }) {
  const [names, setNames] = useState<Names>(() => (code ? known.get(code)?.names : undefined) ?? []);
  const [round, setRound] = useState(0);
  useEffect(() => { const again = () => setRound((value) => value + 1); shown.add(again); return () => { shown.delete(again); }; }, []);
  useEffect(() => {
    // Only the main client database has them.
    if (!code?.startsWith("MKC-")) { setNames([]); return; }
    const kept = known.get(code);
    if (kept && Date.now() - kept.at < FRESH_MS) { setNames(kept.names); return; }
    let current = true;
    waiting.set(code, [...(waiting.get(code) ?? []), (value) => { if (current) setNames(value); }]);
    timer ??= window.setTimeout(flush, 30);
    return () => { current = false; };
  }, [code, round]);
  if (!names.length) return null;
  const text = names.map((name) => name ?? "Kept out").join(", ");
  return <span className={`inline-flex min-h-5 max-w-full items-center rounded-full bg-tint-slate px-2 text-xs font-semibold text-tint-slate-ink ${className}`} data-testid="kept-out-tag" title="Kept out of All clients by a saved filter"><span className="truncate">{text}</span></span>;
}
