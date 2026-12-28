/**
 * Marketing consent (CRM V2 phase 3, migration 0534). The database is the
 * authority: these lists and labels mirror its check constraints, and
 * `consentAllowed` mirrors `customer.marketing_allowed` for display only.
 *
 * Rules:
 *  - A decision is recorded per channel and per kind of message.
 *  - Today's status is the latest decision. With none it is "Not asked", which
 *    is never a yes: consent is not assumed from a visit or a purchase.
 *  - A customer on the do not contact list is never allowed, whatever was recorded.
 */

export const MARKETING_CONSENT_CHANNELS = ["whatsapp", "sms", "call", "email"] as const;
export type MarketingConsentChannel = (typeof MARKETING_CONSENT_CHANNELS)[number];

export const MARKETING_CONSENT_CHANNEL_LABELS: Record<MarketingConsentChannel, string> = {
  whatsapp: "WhatsApp",
  sms: "SMS",
  call: "Phone call",
  email: "Email",
};

export const MARKETING_CONSENT_PURPOSES = ["offers", "greetings", "events"] as const;
export type MarketingConsentPurpose = (typeof MARKETING_CONSENT_PURPOSES)[number];

export const MARKETING_CONSENT_PURPOSE_LABELS: Record<MarketingConsentPurpose, string> = {
  offers: "Offers and new collections",
  greetings: "Birthday, anniversary and festival greetings",
  events: "Exhibitions and events",
};

/** Short labels for the status table's column headings. */
export const MARKETING_CONSENT_PURPOSE_SHORT_LABELS: Record<MarketingConsentPurpose, string> = {
  offers: "Offers",
  greetings: "Greetings",
  events: "Events",
};

/** How the customer told us. There is deliberately no "assumed" or "bought from us". */
export const MARKETING_CONSENT_METHODS = ["in_person", "signed_form", "phone_call", "message_reply", "email_reply", "online_form", "other"] as const;
export type MarketingConsentMethod = (typeof MARKETING_CONSENT_METHODS)[number];

export const MARKETING_CONSENT_METHOD_LABELS: Record<MarketingConsentMethod, string> = {
  in_person: "Said so in the store",
  signed_form: "Signed or ticked a form",
  phone_call: "Said so on a phone call",
  message_reply: "Replied on WhatsApp or SMS",
  email_reply: "Replied by email",
  online_form: "Website or online form",
  other: "Other (say how)",
};

export type MarketingConsentDecision = "opted_in" | "opted_out";
export type MarketingConsentStatus = MarketingConsentDecision | "not_asked";

export const MARKETING_CONSENT_STATUS_LABELS: Record<MarketingConsentStatus, string> = {
  opted_in: "Agreed",
  opted_out: "Opted out",
  not_asked: "Not asked",
};

/** Mirrors customer.marketing_allowed: only an agreement, and never on the do not contact list. */
export function consentAllowed(status: MarketingConsentStatus, doNotContact: boolean): boolean {
  return !doNotContact && status === "opted_in";
}

export type MarketingConsentRequest = Readonly<{
  channels: readonly MarketingConsentChannel[];
  purposes: readonly MarketingConsentPurpose[];
  status: MarketingConsentDecision | null;
  method: MarketingConsentMethod | null;
  /** YYYY-MM-DD in India, the day the customer told us. */
  day: string;
  note: string;
}>;

/**
 * The first problem with a consent decision before it is sent, or null. The
 * server checks the same things; this only saves a round trip. `today` is the
 * India day (YYYY-MM-DD).
 */
export function marketingConsentProblem(request: MarketingConsentRequest, today: string): string | null {
  if (!request.status) return "Choose whether the customer agreed or opted out.";
  if (!request.channels.length) return "Choose at least one channel.";
  if (!request.purposes.length) return "Choose at least one kind of message.";
  if (!request.method) return "Choose how the customer told us.";
  const note = request.note.trim();
  if (request.method === "other" && !note) return "Say how the customer told us.";
  if (note.length > 500) return "Keep the note under 500 characters.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(request.day)) return "Choose the date the customer told us.";
  if (request.day > today) return "The date cannot be in the future.";
  if (request.day < fiveYearsBefore(today)) return "Choose a date up to five years ago.";
  return null;
}

function fiveYearsBefore(day: string): string {
  const year = Number(day.slice(0, 4)) - 5;
  return `${String(year).padStart(4, "0")}${day.slice(4)}`;
}

/** One sentence for a recorded decision, e.g. "Agreed to WhatsApp and SMS for Offers". */
export function describeConsentDecision(status: MarketingConsentDecision, channels: readonly MarketingConsentChannel[], purposes: readonly MarketingConsentPurpose[]): string {
  const list = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  const ch = list(MARKETING_CONSENT_CHANNELS.filter((c) => channels.includes(c)).map((c) => MARKETING_CONSENT_CHANNEL_LABELS[c]));
  const pu = list(MARKETING_CONSENT_PURPOSES.filter((p) => purposes.includes(p)).map((p) => MARKETING_CONSENT_PURPOSE_SHORT_LABELS[p]));
  return `${status === "opted_in" ? "Agreed to" : "Opted out of"} ${ch} for ${pu}`;
}

/**
 * What the customer refused, in short sentences for the top of their page: "Asked for no WhatsApp offers." Channels refused
 * for the same kinds of message are said together. Only a recorded refusal counts; "Not asked" is no refusal, and no yes either.
 */
const together = (items: readonly string[]) => items.length < 2 ? items[0] ?? "" : `${items.slice(0, -1).join(", ")} and ${items.at(-1)!}`;
export function consentRefusals(rows: readonly Readonly<{ channel: string; purpose: string; status: MarketingConsentStatus }>[]): string[] {
  const refused = (channel: string) => MARKETING_CONSENT_PURPOSES.filter((purpose) => rows.some((row) => row.channel === channel && row.purpose === purpose && row.status === "opted_out"));
  const groups = new Map<string, MarketingConsentChannel[]>();
  for (const channel of MARKETING_CONSENT_CHANNELS) { const purposes = refused(channel).join(); if (purposes) groups.set(purposes, [...groups.get(purposes) ?? [], channel]); }
  const every = MARKETING_CONSENT_PURPOSES.join();
  if (groups.get(every)?.length === MARKETING_CONSENT_CHANNELS.length) return ["Asked for no marketing messages at all."];
  const name = (channel: MarketingConsentChannel) => channel === "call" ? "phone" : channel === "email" ? "email" : MARKETING_CONSENT_CHANNEL_LABELS[channel];
  return [...groups].map(([purposes, channels]) => `Asked for no ${together(channels.map(name))} ${purposes === every ? "marketing" : together(purposes.split(",").map((item) => MARKETING_CONSENT_PURPOSE_SHORT_LABELS[item as MarketingConsentPurpose].toLowerCase()))}.`);
}
