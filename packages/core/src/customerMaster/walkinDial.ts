import { isMaskedPhone } from "../phone.ts";
import type { CustomerListRow } from "./list";
import { customerTypeLabel } from "./tags";

/**
 * The New walk-in dialer (owner brief 2026-12-15): which customers of the CRM on screen match the digits typed so far.
 * The database does the matching (that CRM's client list, read as the person); these rules only prepare
 * the question, put the answer in order, and say when the next digit needs no new question.
 */
export const DIAL_LENGTH = 10;
/** The client list answers "+91" and the digits typed from the first one (migration 0579; before it, from the third). */
export const DIAL_MIN_DIGITS = 1;
/** Fewer digits than this and no answer says nothing about who exists: a database without 0579 does not read them. */
export const DIAL_SURE_DIGITS = 3;
export const DIAL_PAGE_SIZE = 50;

/** A typed or pasted mobile as up to 10 digits: "+91 98200 53101", "098200 53101" and "9820053101" are the same. */
export function dialDigits(text: string): string {
  let digits = text.replace(/\D/g, "");
  if (digits.startsWith("0091")) digits = digits.slice(4);
  else if (digits.length > DIAL_LENGTH && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length > DIAL_LENGTH && digits.startsWith("0")) digits = digits.slice(1);
  return digits.slice(0, DIAL_LENGTH);
}

/** The whole number is in, and it can be an Indian mobile. */
export const dialComplete = (digits: string): boolean => digits.length === DIAL_LENGTH;
export const dialValidMobile = (digits: string): boolean => /^[6-9]\d{9}$/.test(digits);
/** The + keeps 8 digits after 91 from being read as a whole 10-digit number. */
export const dialQuery = (digits: string): string => `+91${digits}`;

export type DialPerson = Readonly<{
  client_code: string; name: string | null; phone: string | null; place: string | null;
  type: "Client" | "Probable buyer" | "Lead"; last_contacted_at: string | null; franchise: string | null;
}>;
/** How a person matches: the whole number, its first digits, another number of theirs, or a number hidden from this person. */
export type DialMatch = "exact" | "starts" | "other" | "hidden";
export type DialResult = DialPerson & Readonly<{ match: DialMatch }>;

export function dialPerson(row: CustomerListRow): DialPerson {
  return {
    client_code: row.client_code, name: row.primary_name, phone: row.matched_phone ?? row.primary_phone, place: row.place ?? row.city,
    type: customerTypeLabel(row.segment, row.tags?.includes("marked_buyer")), last_contacted_at: row.last_contacted_at, franchise: row.franchise ?? null,
  };
}

/** Null: the digits are only in the middle of the number, which is not a match for a dialer. */
export function dialMatch(phone: string | null, digits: string): DialMatch | null {
  if (isMaskedPhone(phone)) return "hidden";
  const wanted = `91${digits}`;
  if (phone?.startsWith(wanted)) return phone === wanted && dialComplete(digits) ? "exact" : "starts";
  return phone?.includes(wanted) ? null : "other";
}

const RANK: Readonly<Record<DialMatch, number>> = { exact: 0, starts: 1, hidden: 2, other: 3 };
/** The people who match, best match first, otherwise in the order the server gave (last contact first). */
export function dialResults(people: readonly DialPerson[], digits: string): readonly DialResult[] {
  return people
    .flatMap((person) => { const match = dialMatch(person.phone, digits); return match ? [{ ...person, match }] : []; })
    .sort((a, b) => RANK[a.match] - RANK[b.match]);
}

export type DialPage = Readonly<{ digits: string; people: readonly DialPerson[]; total: number; loaded: number }>;
/**
 * The answer already here for these digits: the same question, or an earlier one whose people are all loaded
 * and all matched on the number shown, so one more digit only leaves some of them out.
 */
export function dialKnown(pages: ReadonlyMap<string, DialPage>, digits: string): DialPage | null {
  for (let length = digits.length; length >= DIAL_MIN_DIGITS; length -= 1) {
    const page = pages.get(digits.slice(0, length));
    if (!page) continue;
    if (length === digits.length) return page;
    // An empty answer for one or two digits can be a database that does not read them: ask again.
    if (!page.total && length < DIAL_SURE_DIGITS) continue;
    if (page.loaded < page.total || !page.people.every((person) => dialMatch(person.phone, page.digits) === "starts")) continue;
    const people = page.people.filter((person) => dialMatch(person.phone, digits) === "starts" || dialMatch(person.phone, digits) === "exact");
    return { digits, people, total: people.length, loaded: people.length };
  }
  return null;
}

/** A mobile as it is read out: "80803 12345". */
export const dialSpaced = (digits: string): string => digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits;

/** The number on a match split where the typed digits end, so the screen can mark them; null when it does not start with them. */
export function dialPhoneParts(phone: string | null, digits: string): Readonly<{ typed: string; rest: string }> | null {
  const match = dialMatch(phone, digits);
  if (!phone || !digits || (match !== "exact" && match !== "starts")) return null;
  const typed = dialSpaced(digits);
  return { typed, rest: dialSpaced(phone.slice(2)).slice(typed.length) };
}
