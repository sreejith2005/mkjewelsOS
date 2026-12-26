import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { loadFullPhoto } from "@jewelos/data/profile/photos";
import { X } from "@/components/icons";
import { useBackLayer } from "@/lib/backStack";
import { usePhoto } from "./photoStore";

/** One person's photo over the whole screen. The small one shows at once and gives way to the full one (Super Admins, 0631). */
export function PhotoViewer({ person, onClose }: Readonly<{ person: Readonly<{ id: string; name: string }>; onClose: () => void }>) {
  const small = usePhoto(person.id);
  const [full, setFull] = useState<string | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  const done = useRef(onClose); done.current = onClose;
  useBackLayer(onClose);
  useEffect(() => { let live = true; loadFullPhoto(person.id).then((next) => { if (live) setFull(next); }, () => undefined); return () => { live = false; }; }, [person.id]);
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden"; close.current?.focus();
    // Before any dialog under it hears the key.
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); done.current(); } else if (event.key === "Tab") { event.preventDefault(); close.current?.focus(); } };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); document.body.style.overflow = overflow; back?.focus(); };
  }, []);
  const src = full ?? small;
  return createPortal(<div aria-label={`Photo of ${person.name}`} aria-modal="true" className="fixed inset-0 z-[95] flex flex-col bg-hero duration-200 animate-in fade-in" onClick={onClose} role="dialog">
    <div className="flex items-center gap-3 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] text-hero-text"><p className="min-w-0 flex-1 truncate text-lg font-bold">{person.name}</p>
      <button aria-label="Close photo" className="grid size-11 place-items-center rounded-full text-hero-text hover:bg-hero-text/10" onClick={onClose} ref={close} type="button"><X className="size-6" /></button></div>
    <div className="flex min-h-0 flex-1 items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {src ? <img alt={person.name} className="aspect-square max-h-full w-[min(100%,45rem)] object-contain" onClick={(event) => event.stopPropagation()} src={src} /> : null}
    </div>
  </div>, document.body);
}
