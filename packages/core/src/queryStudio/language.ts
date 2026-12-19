/**
 * Plain language to Query Studio SQL, without AI: a small, predictable set of English, Hindi and
 * Hinglish phrasings for the client database. The answer is always shown as SQL and as a reading
 * before anything runs, and the SQL is parsed and checked like hand-written SQL, so nothing here can
 * widen what a person may read. When a request is ambiguous or names data that does not exist, it
 * asks one question with the real choices instead of guessing.
 */
export type QueryInterpretation = Readonly<{
  /** Executable SQL in the supported subset, or null when a question must be answered first. */
  sql: string | null;
  /** What was understood, one line per condition. */
  understood: readonly string[];
  /** One clarifying question, with suggestions that are themselves valid SQL. */
  question?: Readonly<{ text: string; options: readonly Readonly<{ label: string; sql: string }>[] }>;
  /** Parts of the request that were not used. */
  ignored: readonly string[];
}>;

const FILLER = new Set(["give", "me", "show", "list", "find", "get", "all", "every", "the", "a", "an", "please", "of", "who", "are", "is", "with", "that", "which", "and", "mujhe", "dikhao", "dikha", "batao", "chahiye", "do", "de", "sabhi", "saare", "sare", "sab", "ke", "ki", "ka", "wale", "waale", "wali", "jo", "hai", "hain", "customers", "customer", "clients", "client", "grahak", "people", "log", "data", "details", "records", "our", "my"]);
const titleCase = (text: string) => text.toLowerCase().replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;

export function interpretQueryText(input: string): QueryInterpretation {
  const text = input.trim().toLowerCase().replace(/[?.!,]+/g, " ").replace(/\s+/g, " ");
  if (!text) return { sql: null, understood: [], ignored: [] };
  if (text.length > 300) return { sql: null, understood: [], ignored: [], question: { text: "Please ask in one short sentence (up to 300 characters).", options: [] } };
  const conditions: string[] = [];
  const understood: string[] = [];
  let rest = ` ${text} `;
  const take = (pattern: RegExp, apply: (match: RegExpExecArray) => void) => {
    const match = pattern.exec(rest);
    if (!match) return;
    apply(match);
    rest = rest.replace(match[0], " ");
  };

  if (/\b(delete|drop|update|insert|truncate|alter|remove|erase|hatao|mitao|badlo|change)\b/.test(text)) {
    return { sql: null, understood: [], ignored: [], question: { text: "Query Studio only reads data; it never changes or removes anything. Ask for the clients you want to see.", options: [] } };
  }
  if (/\b(group by|by city|by store|by branch|city wise|citywise|branch wise|per city|per store)\b/.test(text)) {
    return { sql: null, understood: [], ignored: [], question: { text: "Totals per city or per store are not available in Query Studio yet. Do you want the list instead? The total count is shown above the results.", options: [{ label: "All clients, sorted by city", sql: "SELECT * FROM customers ORDER BY city ASC" }] } };
  }
  if (/\b(gold|golden)\b/.test(text)) {
    const city = /\b([a-z]+)\s+(gold|golden)\b/.exec(text)?.[1];
    const where = city && !FILLER.has(city) ? ` AND city = ${quote(titleCase(city))}` : "";
    return { sql: null, understood: [], ignored: [], question: {
      text: "\"Gold\" can mean two things in the client database. There is no gold loyalty tier. Which one do you mean?",
      options: [
        { label: "Clients who bought gold jewellery (Bought categories contains gold)", sql: `SELECT * FROM customers WHERE bought_categories LIKE '%gold%'${where}` },
        { label: "Clients whose ticket size is marked gold", sql: `SELECT * FROM customers WHERE client_category LIKE '%gold%'${where}` },
      ],
    } };
  }
  if (/\b(birthday|birthdays|janamdin|anniversary|anniversaries)\b/.test(text) && /\b(next|upcoming|aane|coming)\b/.test(text)) {
    return { sql: null, understood: [], ignored: [], question: { text: "Upcoming birthdays and anniversaries by day of the year are not in Query Studio yet (the CRM dashboard lists them). Do you want clients with a date of birth recorded instead?", options: [{ label: "Clients with a date of birth recorded", sql: "SELECT * FROM customers WHERE dob IS NOT NULL" }] } };
  }

  take(/\b(not bought|did not buy|didn't buy|nahi kharida|nahin kharida|leads?)\b/, () => { conditions.push("segment = 'lead'"); understood.push("Client or lead is lead (has not bought)"); });
  take(/\b(buyers?|bought|purchased|kharida|kharidne)\b/, () => { conditions.push("segment = 'client'"); understood.push("Client or lead is Client (has bought)"); });
  take(/\b(do not call|dnd|don't call)\b/, () => { conditions.push("do_not_call = TRUE"); understood.push("Do not call is yes"); });
  take(/\b(?:not (?:contacted|called|reached)|no contact)(?: in| for)?(?: the)?(?: last)? (\d{1,4}) days?\b/, (match) => { conditions.push(`last_attempt_at OLDER THAN ${match[1]} DAYS`); understood.push(`Last interaction more than ${match[1]} days ago`); });
  take(/\b(?:contacted|called|visited|came|aaye|interaction)(?: in| within)?(?: the)? last (\d{1,4}) days?\b/, (match) => { conditions.push(`last_attempt_at WITHIN LAST ${match[1]} DAYS`); understood.push(`Last interaction in the last ${match[1]} days`); });
  take(/\b(?:new|first seen|added)(?: in| within)?(?: the)? last (\d{1,4}) days?\b/, (match) => { conditions.push(`first_seen_at WITHIN LAST ${match[1]} DAYS`); understood.push(`First seen in the last ${match[1]} days`); });
  take(/\b(?:store|branch)\s+([a-z][a-z ]{1,30}?)(?=\s|$)/, (match) => { const value = titleCase(match[1]?.trim() ?? ""); conditions.push(`store = ${quote(value.toUpperCase())}`); understood.push(`Store is ${value.toUpperCase()}`); });
  take(/\bsalesperson\s+([a-z][a-z ]{1,40}?)(?=\s|$)/, (match) => { const value = (match[1] ?? "").trim().toUpperCase(); conditions.push(`salesperson = ${quote(value)}`); understood.push(`Salesperson is ${value}`); });
  let order = "";
  if (/\b(latest|newest|recent|naye)\b/.test(rest)) { order = " ORDER BY first_seen_at DESC"; understood.push("Newest first"); rest = rest.replace(/\b(latest|newest|recent|naye)\b/, " "); }
  // A place: "customers in Mumbai", "Mumbai customers", "Mumbai ke clients", "from Pune".
  take(/\b(?:in|from|at|of)\s+([a-z][a-z]{2,30})\b/, (match) => { const value = titleCase(match[1] ?? ""); if (FILLER.has((match[1] ?? "").toLowerCase())) return; conditions.push(`city = ${quote(value)}`); understood.push(`City is ${value}`); });
  if (!conditions.some((condition) => condition.startsWith("city"))) {
    take(/\b([a-z][a-z]{2,30})\s+(?:(?:ke|wale|waale|ki|ka|sabhi|saare|sare|sab|all)\s+)*(?:customers?|clients?|grahak|buyers?|leads?|log)\b/, (match) => {
      const word = (match[1] ?? "").toLowerCase();
      if (FILLER.has(word) || ["new", "old", "all", "top", "gold", "golden", "newest", "latest", "recent", "first", "last"].includes(word)) return;
      const value = titleCase(word);
      conditions.push(`city = ${quote(value)}`); understood.push(`City is ${value}`);
    });
  }
  let limit = "";
  take(/\b(?:top|first)\s+(\d{1,3})\b/, (match) => { limit = ` LIMIT ${Math.min(500, Number(match[1]))}`; understood.push(`Only the first ${match[1]}`); });
  const ignored = rest.split(" ").filter((word) => word && !FILLER.has(word) && !/^\d+$/.test(word) && !["how", "many", "count", "kitne", "kitna", "number", "total", "days", "day", "last", "in"].includes(word));
  if (!conditions.length && !understood.length) {
    return { sql: null, understood: [], ignored, question: { text: "I could not match that to the client database. Try \"Mumbai customers\", \"buyers in Pune\", \"leads not contacted in 30 days\", or use the Builder or SQL.", options: [] } };
  }
  return { sql: `SELECT * FROM customers${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""}${order}${limit}`, understood, ignored };
}
