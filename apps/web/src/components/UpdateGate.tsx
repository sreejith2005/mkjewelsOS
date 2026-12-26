import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { RefreshCw } from "@/components/icons";
import { chooseBuild, firstTry, isRunning, readReleases, releaseWaiting, setReleaseWaiting, targetBuild, useReleaseState } from "@/lib/release";

const EVERY = 5 * 60_000;
const TYPING = 10 * 60_000;
/** A page this fresh has nothing to lose: it changes to its version by itself. */
const JUST_OPENED = 20_000;
/** The start file of a build, named after its content: `/assets/index-….js`. A development page has none. */
const startFile = (html: string) => /<script[^>]+type="module"[^>]+src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1] ?? null;
const runningFile = () => startFile([...document.querySelectorAll('script[type="module"][src]')].map((script) => `<script type="module" src="${script.getAttribute("src") ?? ""}"`).join(""));

/** The field last written in is still on the page with something in it: not sent, saved or closed yet. */
function stillWriting(typed: Readonly<{ at: number; page: string; field: HTMLElement }> | null): boolean {
  if (!typed || typed.page !== window.location.pathname || Date.now() - typed.at > TYPING || !typed.field.isConnected) return false;
  return !(typed.field instanceof HTMLTextAreaElement || (typed.field instanceof HTMLInputElement && typed.field.type !== "file")) || typed.field.value.trim() !== "";
}

const reload = () => window.location.reload();

/**
 * A page left open keeps running the version it started with. When a newer one is live, JewelOS asks for the update and
 * nothing else can be used until then (owner 2026-12-25): on return to the app, on the next page, or within minutes.
 * It waits only while someone is writing on the page, so half-written work is not lost, for 10 minutes at most.
 * A version not published yet is asked for only from Super Admins (lib/release); a page that just opened changes by itself.
 */
export function UpdateGate({ update = reload }: Readonly<{ update?: () => void }>) {
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const newer = useRef(false);
  const read = useRef(Date.now());
  const opened = useRef(Date.now());
  const { audience } = useReleaseState();
  const typed = useRef<Readonly<{ at: number; page: string; field: HTMLElement }> | null>(null);
  const settle = useCallback(() => {
    if (!newer.current) return;
    if (!stillWriting(typed.current)) setBlocked(true);
  }, []);
  const check = useCallback(async (first = false) => {
    const running = runningFile();
    if (!running || newer.current) { settle(); return; }
    if (!first) read.current = Date.now();
    try {
      const releases = await readReleases();
      if (releases) {
        setReleaseWaiting(releaseWaiting(releases));
        const target = targetBuild(releases, audience);
        if (!target || isRunning(target) || !chooseBuild(target)) return;
        if (Date.now() - opened.current < JUST_OPENED && !typed.current && firstTry(target)) { update(); return; }
        newer.current = true; settle();
        return;
      }
      if (first) return;
      const response = await fetch(`/?version=${Date.now()}`, { cache: "no-store", headers: { Accept: "text/html" } });
      const live = response.ok ? startFile(await response.text()) : null;
      if (live && live !== running) newer.current = true;
    } catch { /* offline: asked again later */ }
    settle();
  }, [audience, settle, update]);
  // Who is signed in decides the version, so it is looked at when the page opens and when that becomes known.
  useEffect(() => { const timer = window.setTimeout(() => void check(true), audience === null ? 2_000 : 0); return () => window.clearTimeout(timer); }, [audience, check]);
  useEffect(() => {
    const wrote = (event: Event) => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) || field.type === "search") return;
      if (event.type === "input" || field.type === "file") typed.current = { at: Date.now(), page: window.location.pathname, field };
    };
    const back = () => { if (document.visibilityState === "visible" && (newer.current || Date.now() - read.current > 60_000)) void check(); };
    const timer = window.setInterval(() => { if (newer.current) settle(); else if (Date.now() - read.current > EVERY) void check(); }, 5_000);
    document.addEventListener("input", wrote, true);
    // Choosing a file leaves the page for a moment; the way back is part of the same work.
    document.addEventListener("click", wrote, true);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    return () => { window.clearInterval(timer); document.removeEventListener("input", wrote, true); document.removeEventListener("click", wrote, true); document.removeEventListener("visibilitychange", back); window.removeEventListener("pageshow", back); };
  }, [check, settle]);
  // Nothing behind it can be reached by keyboard or screen reader either.
  useEffect(() => {
    if (!blocked) return;
    const others = [...document.body.children].filter((node): node is HTMLElement => node instanceof HTMLElement && !node.querySelector("[data-update-gate]"));
    const rest = [...(document.querySelector("[data-update-gate]")?.parentElement?.children ?? [])].filter((node): node is HTMLElement => node instanceof HTMLElement && !node.matches("[data-update-gate]"));
    const closed = [...others, ...rest].filter((node) => !node.inert);
    closed.forEach((node) => { node.inert = true; });
    return () => closed.forEach((node) => { node.inert = false; });
  }, [blocked]);
  if (!blocked) return null;
  return <div aria-labelledby="update-title" aria-modal="true" className="fixed inset-0 z-[9999] grid place-items-center overflow-y-auto bg-task-bg p-6" data-update-gate="" role="alertdialog">
    <div className="w-full max-w-sm text-center">
      <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-tint-gold text-tint-gold-ink"><RefreshCw aria-hidden size={30} /></span>
      <h1 className="mt-5 text-2xl font-extrabold tracking-[-0.02em] text-task-text" id="update-title">Update JewelOS</h1>
      <p className="mt-2 text-task-text-muted">A new version is ready. Update to go on.</p>
      <Button autoFocus className="mt-6 h-12 w-full rounded-2xl text-base" disabled={busy} onClick={() => { setBusy(true); update(); }} type="button">{busy ? "Updating…" : "Update now"}</Button>
    </div>
  </div>;
}
