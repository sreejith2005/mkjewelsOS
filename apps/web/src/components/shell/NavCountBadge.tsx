/** A count chip on a navigation item (Ask Kiara: open questions for you). */
export function NavCountBadge({ count, label }: { count: number | undefined; label: string }) {
  if (!count) return null;
  return <span aria-label={`${count} ${label}`} className="ml-auto min-w-5 rounded-full bg-gold px-1.5 text-center text-xs font-bold leading-5 text-on-gold hover:brightness-105" role="status">{count > 99 ? "99+" : count}</span>;
}
