import type { AttendanceLocation } from "@jewelos/core/attendance";
import { MapPin } from "@/components/icons";

type Point = Readonly<{ latitude: number; longitude: number }>;
const HEIGHT = 230;
const RING = 62;

/** Where the person stands from the place's pin, in pixels, true to scale up to the edge of the drawing. */
export function radiusOffset(place: AttendanceLocation, person: Point): Readonly<{ x: number; y: number; toScale: boolean }> {
  const north = (person.latitude - Number(place.latitude)) * 111320;
  const east = (person.longitude - Number(place.longitude)) * 111320 * Math.cos((Number(place.latitude) * Math.PI) / 180);
  const scale = RING / Math.max(Number(place.radius_m), 1);
  const [x, y] = [east * scale, -north * scale];
  const length = Math.hypot(x, y);
  const limit = 92;
  return length <= limit ? { x, y, toScale: true } : { x: (x / length) * limit, y: (y / length) * limit, toScale: false };
}

/**
 * The check-in place, its allowed radius and the person's dot, drawn from the real coordinates. There is no street map:
 * JewelOS sends nobody's location to a map company, so nothing here pretends to be one.
 */
export function RadiusMap({ inside, person, place }: Readonly<{ inside: boolean; person: Point | null; place: AttendanceLocation | null }>) {
  const spot = place && person ? radiusOffset(place, person) : null;
  return <div aria-hidden className="relative overflow-hidden bg-tint-green/60 dark:bg-tint-green/40" style={{ height: HEIGHT }}>
    <svg className="absolute left-1/2 top-0 -translate-x-1/2" height={HEIGHT} viewBox={`-300 ${-HEIGHT / 2 + 12} 600 ${HEIGHT}`} width="600">
      {[110, 158, 206, 254, 302].map((radius) => <circle className="stroke-tint-green-ink" cx="0" cy="0" fill="none" key={radius} opacity="0.13" r={radius} />)}
      {place ? <circle className={inside ? "fill-hero-green stroke-tint-green-ink" : "fill-task-text-muted stroke-task-text-muted"} cx="0" cy="0" fillOpacity="0.18" r={RING} strokeDasharray="2 6" strokeLinecap="round" strokeWidth="2" /> : null}
      {spot ? <g><line className="stroke-task-text-muted" opacity={spot.toScale ? 0 : 0.6} strokeDasharray="3 5" x1="0" x2={spot.x} y1="0" y2={spot.y} /><circle className={inside ? "fill-hero-green" : "fill-task-overdue"} cx={spot.x} cy={spot.y} opacity="0.25" r="15" /><circle className={inside ? "fill-tint-green-ink stroke-task-bg" : "fill-task-overdue stroke-task-bg"} cx={spot.x} cy={spot.y} r="7" strokeWidth="3" /></g> : null}
    </svg>
    {place ? <MapPin className="absolute left-1/2 -translate-x-1/2 -translate-y-full text-tint-green-ink" size={40} style={{ top: HEIGHT / 2 - 8 }} weight="fill" /> : null}
  </div>;
}
