import { describe, expect, it } from "vitest";
import type { ClientPersona } from "./clientPersona";
import { clientSummary, spokenName, summaryText, type ClientSummaryInput } from "./clientSummary";

const TODAY = "2026-12-28";
type Loose = { [K in keyof ClientSummaryInput]?: K extends "client" | "journey" ? Partial<ClientSummaryInput[K]> : ClientSummaryInput[K] };
const persona = (over: Partial<ClientPersona> & { gender?: string; calls?: number; reached?: number; wedding?: [string, string] } = {}): ClientPersona => {
  const { gender, calls = 0, reached = 0, wedding, ...rest } = over;
  const fact = (value: string) => ({ label: "", value, at: "2026-01-01" });
  return {
    facts: { ...(gender ? { gender: fact(gender) } : {}), ...(wedding ? { wedding_month: fact(wedding[0]), wedding_year: fact(wedding[1]) } : {}) }, birthday: null, anniversary: null,
    journey: { calls, calls_reached: reached } as ClientPersona["journey"], bought_days: 0, last_came_at: null, came_days: 0, stores: [], staff: [], reasons: [], times: { n: 0, weekend: 0, morning: 0, afternoon: 0, evening: 0 },
    reached: [], categories: [], family: 0, referred_by: null, referrals: 0, do_not_call: false, segment: null, events: [], ...rest,
  };
};
function input(over: Loose = {}): ClientSummaryInput {
  return {
    recent_visit: null, latest_purchase: null, next_follow_up: null, categories: [], persona: null, brief: [], ...over,
    client: { name: "Asha Mehta", segment: "lead", do_not_call: false, archived: false, archive_reason: null, first_seen_at: null, original_source: null, ...over.client },
    journey: { total: 1, first_interaction_at: null, latest_interaction_at: null, last_purchase_at: null, ...over.journey, counts: { purchase: 0, visit: 0, call: 0, message: 0, ...over.journey?.counts } },
  };
}
/** The whole text; the two sentences that most of these clients end with are tested once, below. */
const whole = (over: Loose = {}) => summaryText(clientSummary(input(over), TODAY));
const say = (over: Loose = {}) => whole(over).replace(" No follow-up is planned.", "").replace(" No call is written down.", "");
const facts = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { label: "", value, at: "2026-01-01" }]));
const n = (purchase: number, visit = 0, call = 0, message = 0) => ({ purchase, visit, call, message });
const visit = (at: string) => ({ occurred_at: at, interaction_code: "MKI-1" });
const want = (value: string, at: string) => [{ key: "looking_for" as const, label: "Looking for", value, at, code: "MKI-9" }];

describe("the client in plain sentences", () => {
  it("1. the whole of a rich buyer, in the fixed order", () => {
    expect(say({
      client: { name: "ASHA MEHTA", segment: "buyer" }, journey: { counts: n(2, 6), last_purchase_at: "2026-11-04T06:00:00Z", latest_interaction_at: "2026-12-19T06:00:00Z" },
      categories: [{ category: "Bangles", seen: 5, bought: 1 }, { category: "CHAIN", seen: 3, bought: 1 }, { category: "Ring", seen: 1, bought: 0 }],
      brief: want("Wedding set, BLE184676 OLD CHAIN, Bangles", "2026-12-19T06:00:00Z"),
      persona: persona({ gender: "Female", wedding: ["February", "2027"], stores: [{ name: "Bandra", n: 6 }], staff: [{ name: "MEERA", n: 4 }], times: { n: 6, weekend: 5, morning: 2, afternoon: 2, evening: 2 } }),
      next_follow_up: { kind: "call_later", due_at: "2026-12-29T06:00:00Z", reason: "OLD CHAIN EXCHANGE" },
    })).toBe("Asha has bought 2 times, last on 4 Nov 2026. She likes bangles and chain and is now looking for wedding set and old chain. The wedding is in February 2027. She usually comes to Bandra on weekends, mostly with Meera. Call her back tomorrow: old chain exchange.");
  });
  it("2. bought once", () => expect(say({ journey: { counts: n(1, 1), last_purchase_at: "2026-12-05T06:00:00Z" } })).toBe("Asha has bought once, on 5 Dec 2026."));
  it("3. a purchase without a date says no date", () => expect(say({ journey: { counts: n(3) } })).toBe("Asha has bought 3 times."));
  it("4. visited, not bought, with the reason given", () => expect(say({ journey: { counts: n(0, 2) }, recent_visit: visit("2026-12-01T06:00:00Z"), persona: persona({ gender: "F", reasons: [{ name: "PRICE TOO HIGH", n: 2 }] }) }))
    .toBe("Asha has come to the store 2 times, last on 1 Dec 2026, but has not bought yet. The reason given for not buying: price too high."));
  it("5. one visit", () => expect(say({ journey: { counts: n(0, 1) }, recent_visit: visit("2026-12-01T06:00:00Z") })).toBe("Asha has come to the store once, on 1 Dec 2026, but has not bought yet."));
  it("6. a visit without a date", () => expect(say({ journey: { counts: n(0, 1) } })).toBe("Asha has come to the store once but has not bought yet."));
  it("7. never reached", () => expect(say({ client: { original_source: "Instagram" }, journey: { counts: n(0, 0, 3), first_interaction_at: "2026-12-06T06:00:00Z" }, persona: persona({ calls: 3 }) })).toBe("New lead from Instagram on 6 Dec 2026. Called 3 times, not reached yet."));
  it("8. only calls, some answered", () => expect(say({ client: { original_source: "Instagram" }, journey: { counts: n(0, 0, 5), first_interaction_at: "2026-08-06T06:00:00Z" }, persona: persona({ calls: 5, reached: 2 }) })).toBe("Lead from Instagram on 6 Aug 2026. Called 5 times, reached 2 times. Has not come to the store yet."));
  it("9. calls are counted, not judged, while the rest cannot be read", () => expect(say({ journey: { counts: n(0, 0, 3) } })).toBe("Lead. Called 3 times."));
  it("10. do not call: no reminder to call, whatever is planned", () => {
    const text = say({ client: { do_not_call: true }, journey: { counts: n(1), last_purchase_at: "2026-12-05T06:00:00Z" }, next_follow_up: { kind: "hot", due_at: "2026-12-29T06:00:00Z", reason: "Call" }, persona: persona({ gender: "male" }) });
    expect(text).toBe("Asha has bought once, on 5 Dec 2026. Do not call him.");
  });
  it("11. do not contact", () => expect(say({ client: { archived: true, archive_reason: "do_not_contact", do_not_call: true }, journey: { counts: n(1) } })).toBe("Asha has bought once. Do not contact them."));
  it("12. no name", () => expect(say({ client: { name: null }, journey: { counts: n(0, 1) } })).toBe("This client has come to the store once but has not bought yet."));
  it("13. a name that is no name", () => expect(say({ client: { name: "UNKNOWN" }, journey: { counts: n(1) } })).toBe("This client has bought once."));
  it("14. nothing at all", () => expect(say({ client: { name: null }, journey: { total: 0 } })).toBe("Lead. No contact is written down yet."));
  it("15. only added", () => expect(say({ client: { first_seen_at: "2026-12-20T06:00:00Z" }, journey: { total: 0 } })).toBe("New lead since 20 Dec 2026. No contact is written down yet."));
  it("16. one message", () => expect(say({ journey: { counts: n(0, 0, 0, 1) } })).toBe("Lead. Only one message so far."));
  it("17. very old", () => expect(say({ journey: { counts: n(1), last_purchase_at: "2021-05-02T06:00:00Z", latest_interaction_at: "2021-05-02T06:00:00Z" } })).toBe("Asha has bought once, on 2 May 2021. The last contact was 5 years ago."));
  it("18. quiet for over a year", () => expect(say({ journey: { counts: n(1), latest_interaction_at: "2025-11-02T06:00:00Z" } })).toContain("The last contact was over a year ago."));
  it("19. conflicting: marked as a buyer without a purchase", () => expect(say({ client: { segment: "buyer" }, journey: { counts: n(0) } })).toBe("Asha is marked as a buyer, but no purchase or store visit is written down."));
  it("20. conflicting: marked as a buyer, only visits", () => expect(say({ client: { segment: "buyer" }, journey: { counts: n(0, 1) } })).toBe("Asha has come to the store once. The records mark a buyer, but no purchase is written down."));
  it("21. a date in the future is not said as the past", () => expect(say({ journey: { counts: n(1), last_purchase_at: "2027-05-02T06:00:00Z", latest_interaction_at: "2027-05-02T06:00:00Z" } })).toBe("Asha has bought once."));
  it("22. gender only when it is recorded", () => {
    const categories = [{ category: "Rings", seen: 3, bought: 0 }];
    expect(say({ journey: { counts: n(1) }, categories })).toContain("They like rings.");
    expect(say({ journey: { counts: n(1) }, categories, persona: persona({ gender: "Male" }) })).toContain("He likes rings.");
    expect(say({ journey: { counts: n(1) }, categories, persona: persona({ gender: "Other" }) })).toContain("They like rings.");
  });
  it("23. looked at once is not liking", () => expect(say({ journey: { counts: n(0, 1) }, categories: [{ category: "Necklace", seen: 1, bought: 0 }] })).toContain("They have looked at necklace."));
  it("24. a wish is gone once they bought, and an old one has its day", () => {
    expect(say({ journey: { counts: n(1), last_purchase_at: "2026-12-20T06:00:00Z" }, brief: want("Ring", "2026-12-19T06:00:00Z") })).not.toContain("ring");
    expect(say({ journey: { counts: n(0, 1) }, brief: want("Ring", "2026-03-19T06:00:00Z") })).toContain("They asked for ring on 19 Mar 2026.");
  });
  it("25. a wedding already past, or without its year, is not said", () => {
    expect(say({ persona: persona({ wedding: ["February", "2026"] }) })).not.toContain("wedding");
    expect(say({ persona: persona({ wedding: ["February", ""] }) })).not.toContain("wedding");
    expect(say({ persona: persona({ wedding: ["", "2027"] }) })).not.toContain("wedding");
  });
  it("26. habits need more than one visit", () => {
    expect(say({ journey: { counts: n(0, 1) }, persona: persona({ stores: [{ name: "Bandra", n: 1 }], staff: [{ name: "Meera", n: 1 }], times: { n: 1, weekend: 1, morning: 0, afternoon: 0, evening: 1 } }) })).not.toContain("usually");
    expect(say({ journey: { counts: n(0, 4) }, persona: persona({ stores: [{ name: "Bandra", n: 2 }, { name: "Khar", n: 2 }] }) })).not.toContain("usually");
    expect(say({ journey: { counts: n(0, 4) }, persona: persona({ times: { n: 4, weekend: 0, morning: 0, afternoon: 0, evening: 4 } }) })).toContain("They usually come on weekdays in the evening.");
  });
  it("27. a follow-up that is late, today, soon, and later", () => {
    const next = (due: string, reason: string | null = null) => say({ next_follow_up: { kind: "hot", due_at: due, reason } }).replace("Lead. ", "");
    expect(next("2026-12-24T06:00:00Z", "NO ANSWER.")).toBe("The follow-up is 4 days late: no answer.");
    expect(next("2026-12-28T06:00:00Z")).toBe("Follow up with them today.");
    expect(next("2027-01-14T06:00:00Z")).toBe("Follow up with them in 17 days.");
    expect(next("2027-05-14T06:00:00Z")).toBe("Follow up with them on 14 May 2027.");
  });
  it("28. an archived client gets no next step", () => expect(say({ client: { archived: true, archive_reason: "duplicate" }, next_follow_up: { kind: "hot", due_at: "2026-12-29T06:00:00Z", reason: null } })).toBe("Lead."));

  it("29. a buyer nobody here has met: place, work, history, wishes, people, last words and what to do", () => {
    const text = whole({
      client: { name: "ASHOK J NAIR", segment: "buyer", first_seen_at: "2025-02-26T06:00:00Z", original_source: "OLD CLIENT", city: "Dahod", state: "Gujarat" },
      journey: { total: 3, counts: n(2, 1), last_purchase_at: "2025-04-30T06:00:00Z", latest_interaction_at: "2026-12-27T06:00:00Z", first_interaction_at: "2025-02-26T06:00:00Z" },
      recent_visit: { occurred_at: "2026-12-27T06:00:00Z", interaction_code: "MKI-1", branch: "Bandra", outcome: "ORDER PLACED" }, categories: [{ category: "Chain gold", seen: 1, bought: 1 }],
      brief: [{ key: "remark", label: "Remark", value: "Chain pasand aai order diya + size", at: "2026-12-27T06:00:00Z", code: "MKI-1" }],
      persona: persona({ facts: facts({ gender: "Male", occupation: "BUSINESS", product_requirement: "Chains", client_category: "1 to 3 lakh", potential: "⭐⭐⭐⭐ Hot lead", potential_reason: "Shortlisted products", beverage: "Cold Coffee", snack: "Sev Puri", communication_preference: "WhatsApp" }),
        staff: [{ name: "BHUMIKA SHAH", n: 1 }], family: 1, referrals: 2, birthday: { month: 1, day: 14, year: 1986 } }),
    });
    expect(text).toBe("Ashok has bought 2 times, last on 30 Apr 2025. His last store visit was on 27 Dec 2026 at Bandra: order placed. He lives in Dahod, Gujarat. His work: Business. He has been with us since 26 Feb 2025 and first came through: Old client. "
      + "1 other family member is also with us and he has referred 2 people. He likes chain gold. Asked for: chains. Ticket size: 1 to 3 lakh. Marked as hot lead, because: shortlisted products. Last attended by Bhumika Shah. No call is written down. He prefers contact by WhatsApp. "
      + "Last remark, 27 Dec 2026: Chain pasand aai order diya + size. No follow-up is planned. Birthday in 17 days. In the store, offer cold coffee and sev puri.");
  });
  it("30. answers that say nothing are not said", () => {
    const text = whole({ journey: { counts: n(1, 1) }, persona: persona({ facts: facts({ beverage: "None", snack: "Not_interested", occupation: "N/A", potential: "⭐", product_requirement: "-" }) }) });
    expect(text).not.toMatch(/offer|work|Marked|Asked|interested/);
  });
  it("31. a wish already said is not said again", () => expect(whole({ journey: { counts: n(0, 1) }, brief: want("Chains", "2026-12-19T06:00:00Z"), persona: persona({ facts: facts({ product_requirement: "CHAINS" }) }) }).match(/chains/gi)).toHaveLength(1));
  it("32. calls after a visit, as far as they were reached", () => {
    const calls = (made: number, reached: number) => whole({ journey: { counts: n(1, 0, made) }, persona: persona({ calls: made, reached }) });
    expect(calls(4, 3)).toContain("Called 4 times, reached 3 times."); expect(calls(2, 2)).toContain("Called 2 times and always reached."); expect(calls(2, 0)).toContain("Called 2 times, not reached yet.");
  });
  it("33. the remark out of a form's questions, and a long one cut at a word", () => {
    const remark = (value: string) => whole({ brief: [{ key: "remark", label: "Remark", value, at: null, code: null }] });
    expect(remark("- DID YOU SEND MESSAGE ON WHATSAPP? : NO\n- REMARK: WANTS TO SEE CZ SETS")).toContain("Last remark: Wants to see CZ sets.");
    expect(remark("- DID YOU SEND MESSAGE ON WHATSAPP? : NO")).not.toContain("Last remark");
    expect(remark("word ".repeat(80))).toMatch(/word…/);
  });
  it("34. someone not to be called gets no invitation and no birthday call", () => {
    expect(whole({ client: { do_not_call: true }, journey: { counts: n(1, 1) }, persona: persona({ birthday: { month: 12, day: 30, year: null }, facts: facts({ beverage: "Tea" }) }) })).toBe("Asha has bought once. Do not call them.");
  });

  it("never says that something is not recorded, undefined or null, and every bold part has its proof", () => {
    const parts = clientSummary(input({ journey: { counts: n(1, 1, 1, 1) }, brief: want("Ring", "2026-12-19T06:00:00Z"), persona: persona() }), TODAY).flatMap((sentence) => sentence.parts);
    expect(parts.map((part) => typeof part === "string" ? part : part.text).join("")).not.toMatch(/not recorded|undefined|null|NaN/);
    expect(parts.filter((part) => typeof part !== "string")).toEqual([{ text: "bought once", proof: { kind: "tab", tab: "purchases" } }, { text: "ring", proof: { kind: "contact", code: "MKI-9" } }, { text: "once", proof: { kind: "tab", tab: "timeline" } }]);
  });
  it("says the name people use", () => {
    expect(["Mrs Shah", "DR. MEHTA", "asha", "9820012345", "", "Riya D'souza"].map(spokenName)).toEqual(["Mrs Shah", "Dr. Mehta", "Asha", null, null, "Riya"]);
  });
});
