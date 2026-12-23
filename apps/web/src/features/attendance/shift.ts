/** Length of a shift in minutes from two "HH:MM" clock times; a shift that ends after midnight is counted through it. */
export function shiftMinutes(start: string | null | undefined, end: string | null | undefined): number {
  const read = (value: string | null | undefined) => { const match = /^(\d{1,2}):(\d{2})/.exec(value ?? ""); return match ? Number(match[1]) * 60 + Number(match[2]) : null; };
  const [from, to] = [read(start), read(end)];
  if (from === null || to === null) return 0;
  return to > from ? to - from : to + 1440 - from;
}
