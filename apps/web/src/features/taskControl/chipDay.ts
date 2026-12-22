/** A day on a filter chip: 22 Dec 2026. */
export const chipDay = (day: string | null | undefined) => day ? new Date(`${day}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "any day";
