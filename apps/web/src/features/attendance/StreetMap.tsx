import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { AttendanceLocation } from "@jewelos/core/attendance";
import { MapPin, Minus, Plus } from "@/components/icons";
import { cn } from "@/lib/utils";
import { RadiusMap } from "./RadiusMap";

type Point = Readonly<{ latitude: number; longitude: number }>;
type Place = Pick<AttendanceLocation, "latitude" | "longitude" | "radius_m">;
const MIN_ZOOM = 13;
const MAX_ZOOM = 19;

const world = (point: Point, zoom: number) => {
  const size = 256 * 2 ** zoom;
  const sin = Math.sin((Number(point.latitude) * Math.PI) / 180);
  return { x: ((Number(point.longitude) + 180) / 360) * size, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size };
};
export const metresPerPixel = (latitude: number, zoom: number) => (156543.034 * Math.cos((Number(latitude) * Math.PI) / 180)) / 2 ** zoom;

/** The closest zoom that shows the whole allowed circle, and the person with it when they are near. */
export function fittingZoom(place: Place | null, person: Point | null, width: number, height: number): number {
  if (!place) return 17;
  const reach = Math.min(width, height) / 2 - 34;
  const [a, b] = person ? [world(place, MAX_ZOOM), world(person, MAX_ZOOM)] : [null, null];
  const apart = a && b ? Math.hypot(a.x - b.x, a.y - b.y) * metresPerPixel(place.latitude, MAX_ZOOM) : 0;
  const metres = Number(place.radius_m) + (apart > 3000 ? 0 : apart);
  for (let zoom = 18; zoom > 14; zoom -= 1) if (metres / metresPerPixel(place.latitude, zoom) <= reach) return zoom;
  return 14;
}

/**
 * A plain street map of where the person stands: the check-in place with its allowed circle and the person's dot with the
 * phone's precision. OpenStreetMap squares, only the few in view and kept by the browser; no map library. The service
 * is asked for map squares, never told who is looking. Without internet the drawn circle (RadiusMap) stands in.
 * Their rules (operations.osmfoundation.org/policies/tiles): the credit stays visible, nothing is fetched ahead.
 */
export function StreetMap({ accuracy, className, controls = true, credit = "bottom-0", inside, person, place }: Readonly<{ accuracy?: number | undefined; className?: string; controls?: boolean; /** Where the credit sits, clear of what overlaps the map. */ credit?: string; inside: boolean; person: Point | null; place: Place | null }>) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Readonly<{ id: number; x: number; y: number }> | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [chosenZoom, setZoom] = useState<number | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [seen, setSeen] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const middle = person ?? place;
  // Moving to another spot brings the map back to the person.
  useEffect(() => { setOffset({ x: 0, y: 0 }); setZoom(null); }, [middle?.latitude, middle?.longitude]);
  const zoom = chosenZoom ?? fittingZoom(place, person, size.width || 360, size.height || 280);

  const view = useMemo(() => {
    if (!middle || !size.width) return null;
    const centre = world(middle, zoom);
    const [left, top] = [centre.x - offset.x - size.width / 2, centre.y - offset.y - size.height / 2];
    const [z, tile] = [zoom, 256];
    const tiles: { key: string; src: string; x: number; y: number }[] = [];
    for (let x = Math.floor(left / tile); x * tile < left + size.width; x += 1) for (let y = Math.floor(top / tile); y * tile < top + size.height; y += 1) {
      if (y >= 0 && y < 2 ** z) tiles.push({ key: `${z}/${x}/${y}`, src: `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, x: x * tile - left, y: y * tile - top });
    }
    const at = (point: Point) => { const spot = world(point, zoom); return { x: spot.x - left, y: spot.y - top }; };
    return { tiles, place: place ? at(place) : null, person: person ? at(person) : null };
  }, [middle, offset, person, place, size, zoom]);

  if (failed || !middle) return <div className={cn("relative overflow-hidden", className)}><RadiusMap inside={inside} person={person} place={place as AttendanceLocation | null} /></div>;
  const metres = (value: number) => value / metresPerPixel(middle.latitude, zoom);
  const change = (step: number) => {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom + step));
    setOffset((now) => ({ x: now.x * 2 ** (next - zoom), y: now.y * 2 ** (next - zoom) }));
    setZoom(next);
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from || from.id !== event.pointerId) return;
    drag.current = { id: from.id, x: event.clientX, y: event.clientY };
    setOffset((now) => ({ x: now.x + event.clientX - from.x, y: now.y + event.clientY - from.y }));
  };
  const button = "grid size-11 place-items-center bg-task-bg text-task-text hover:bg-task-muted disabled:text-task-text-muted/50";
  return <div className={cn("relative overflow-hidden bg-task-muted", className)} ref={box}>
    <div aria-label={`Map${place ? " of the check-in place" : ""}${person ? " and where you are" : ""}`} className="absolute inset-0 cursor-grab touch-pan-y active:cursor-grabbing" role="img"
      onPointerCancel={() => { drag.current = null; }} onPointerDown={(event) => { drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture?.(event.pointerId); }} onPointerMove={move} onPointerUp={() => { drag.current = null; }}>
      {view?.tiles.map((item) => <img alt="" className="pointer-events-none absolute max-w-none select-none dark:brightness-90 dark:hue-rotate-180 dark:invert" draggable={false} key={item.key} onError={() => { if (!seen) setFailed(true); }} onLoad={() => setSeen(true)} src={item.src} style={{ left: item.x, top: item.y, width: 256, height: 256 }} />)}
      {view ? <svg aria-hidden className="pointer-events-none absolute inset-0" height={size.height} width={size.width}>
        {view.place && place ? <circle className={inside ? "fill-hero-green stroke-hero-green" : "fill-task-overdue stroke-task-overdue"} cx={view.place.x} cy={view.place.y} fillOpacity="0.14" r={metres(Number(place.radius_m))} strokeWidth="2.5" /> : null}
        {view.person ? <g>{accuracy ? <circle className="fill-hero" cx={view.person.x} cy={view.person.y} fillOpacity="0.14" r={Math.max(15, metres(accuracy))} /> : null}<circle className={cn("stroke-task-bg", inside ? "fill-hero-green" : "fill-task-overdue")} cx={view.person.x} cy={view.person.y} r="9" strokeWidth="3.5" /></g> : null}
      </svg> : null}
      {view?.place ? <MapPin aria-hidden className="pointer-events-none absolute -translate-x-1/2 -translate-y-full text-tint-gold-ink" size={30} style={{ left: view.place.x, top: view.place.y + 2 }} weight="fill" /> : null}
    </div>
    {controls ? <div className="absolute right-3 top-[4.25rem] overflow-hidden rounded-[1.375rem] shadow-card"><button aria-label="Zoom in" className={cn(button, "border-b border-task-border")} disabled={zoom >= MAX_ZOOM} onClick={() => change(1)} type="button"><Plus size={18} /></button><button aria-label="Zoom out" className={button} disabled={zoom <= MIN_ZOOM} onClick={() => change(-1)} type="button"><Minus size={18} /></button></div> : null}
    <p className={cn("absolute right-0 rounded-l bg-task-bg/85 px-1.5 text-[11px] leading-4 text-task-text", credit)}><a href="https://www.openstreetmap.org/copyright" rel="noreferrer" target="_blank">© OpenStreetMap contributors</a></p>
  </div>;
}
