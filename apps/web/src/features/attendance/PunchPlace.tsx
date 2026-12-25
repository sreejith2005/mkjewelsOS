import { useState } from "react";
import { ATTENDANCE_PLACE, type AttendancePunch } from "@jewelos/core/attendance";
import { ExternalLink, MapPin, SignIn, SignOut } from "@/components/icons";
import { IconTile } from "@/components/kit";
import { cn } from "@/lib/utils";
import { clock } from "./parts";
import { StreetMap } from "./StreetMap";

type Point = Readonly<{ latitude: number | null; longitude: number | null }>;

/** The coordinates as a link that opens the exact pin in Google Maps. */
export function PinLink({ latitude, longitude }: Point) {
  if (latitude === null || longitude === null) return null;
  const pin = `${Number(latitude).toFixed(6)}, ${Number(longitude).toFixed(6)}`;
  return <a className="inline-flex min-h-8 items-center gap-1 text-[13px] font-semibold tabular-nums text-task-text underline decoration-task-border underline-offset-4 hover:decoration-task-text" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pin.replace(" ", ""))}`} rel="noreferrer noopener" target="_blank">{pin}<ExternalLink aria-label="in Google Maps" size={14} /></a>;
}

/** One check-in or check-out: when, at which place, how far from its pin, and the position itself on a map. */
export function PunchPlace({ open: startOpen = false, person, punch }: Readonly<{ open?: boolean; /** Name the person: a list of several people. */ person?: boolean; punch: AttendancePunch }>) {
  const [open, setOpen] = useState(startOpen);
  const { latitude, longitude, location } = punch;
  const located = latitude !== null && longitude !== null;
  const where = [location?.name ?? ATTENDANCE_PLACE[punch.place], location && punch.place !== "office" ? ATTENDANCE_PLACE[punch.place] : null, punch.distance !== null ? `${punch.distance.toLocaleString("en-IN")} m from the pin` : null].filter(Boolean).join(", ");
  return <li className="py-3 first:pt-0 last:pb-0">
    <div className="flex items-start gap-3">
      <IconTile icon={punch.kind === "in" ? SignIn : SignOut} size={36} tone={punch.kind === "in" ? "green" : "slate"} />
      <div className="min-w-0 flex-1">
        {person ? <p className="break-words text-[15px] font-bold text-task-text">{punch.name}</p> : null}
        <p className={cn("text-sm text-task-text", !person && "font-semibold", punch.replaced && "line-through")}>{punch.kind === "in" ? "Checked in" : "Checked out"} {clock(punch.at)}</p>
        <p className="break-words text-[13px] text-task-text-muted">{punch.replaced ? "Replaced by a correction. " : ""}{punch.source === "regularized" ? "Corrected time, no location" : where}</p>
        {punch.note ? <p className="break-words text-[13px] text-task-text-muted">{punch.note}</p> : null}
        {located ? <PinLink latitude={latitude} longitude={longitude} /> : null}
      </div>
      {located ? <button aria-expanded={open} aria-label={`Map of ${person ? `${punch.name}'s ` : "the "}${punch.kind === "in" ? "check-in" : "check-out"} at ${clock(punch.at)}`} className="grid size-11 shrink-0 place-items-center rounded-full text-task-text hover:bg-task-muted" onClick={() => setOpen(!open)} type="button"><MapPin size={20} weight={open ? "fill" : "regular"} /></button> : null}
    </div>
    {open && located ? <StreetMap accuracy={punch.accuracy ?? undefined} className="mt-3 h-52 overflow-hidden rounded-2xl" inside={punch.place === "office"} person={{ latitude, longitude }} place={location} /> : null}
  </li>;
}
