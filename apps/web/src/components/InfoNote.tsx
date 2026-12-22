import { useId, useState } from "react";
import { Info } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * How a figure is counted, out of sight until someone asks (owner 2026-12-16: pages do not explain themselves to
 * users). A small "i" beside a title, or with `caption` a line of its own. Put it in a wrapping flex row: the text
 * opens on its own line. Warnings, errors and empty states are never put in here.
 */
export function InfoNote({ label, text, caption }: Readonly<{ label: string; text: string; caption?: string }>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button aria-controls={id} aria-expanded={open} aria-label={caption ? undefined : `About ${label}`}
        className={cn("inline-flex min-h-11 items-center justify-center gap-1 rounded-full text-xs font-medium text-task-text-muted hover:text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold sm:min-h-8", caption ? "pr-2" : "-my-2 min-w-11 sm:min-w-8")}
        onClick={() => setOpen((value) => !value)} type="button">
        <Info aria-hidden className="size-4 shrink-0" />{caption}
      </button>
      {open ? <p className="basis-full text-xs font-normal leading-relaxed text-task-text-muted" id={id}>{text}</p> : null}
    </>
  );
}
