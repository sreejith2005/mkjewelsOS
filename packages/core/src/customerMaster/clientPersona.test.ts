import { describe, expect, it } from "vitest";
import { clientPersonaGroups, clientPersonaTags, timelineEntryFacts, type ClientPersona } from "./clientPersona";

const TODAY = "2026-12-16";
const empty: ClientPersona = {
  facts: {}, birthday: null, anniversary: null,
  journey: { first_contact_at: null, first_source: null, last_contact_at: null, last_reached_at: null, first_visit_at: null, last_visit_at: null, first_purchase_at: null, last_purchase_at: null,
    purchases: 0, visits: 0, calls: 0, calls_reached: 0, messages: 0, undated: 0 },
  bought_days: 0, last_came_at: null, came_days: 0, stores: [], staff: [], reasons: [], times: { n: 0, weekend: 0, morning: 0, afternoon: 0, evening: 0 },
  reached: [], categories: [], family: 0, referred_by: null, referrals: 0, do_not_call: false, segment: null, events: [],
};
const facts = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { label: key, value, at: "2026-12-01T07:00:00Z" }]));
const flat = (p: ClientPersona) => Object.fromEntries(clientPersonaGroups(p, TODAY).flatMap((group) => group.rows.map((row) => [row.label, row.value])));
const tags = (p: ClientPersona) => clientPersonaTags(p, TODAY).map((tag) => tag.label);

describe("client persona", () => {
  it("says nothing about a client nothing is known of", () => {
    expect(clientPersonaGroups(empty, TODAY)).toEqual([]);
    expect(clientPersonaTags(empty, TODAY)).toEqual([]);
  });

  it("puts what is kept and counted in plain words", () => {
    const rows = flat({
      ...empty, came_days: 5, bought_days: 2, family: 2, referrals: 1, referred_by: "Zzq Ravi",
      birthday: { month: 12, day: 28, year: 1990 }, anniversary: { month: 11, day: 2, year: null },
      facts: facts({ beverage: "Masala tea", sugar: "Less", snack: "Cookies", bridal: "Bridal", wedding_month: "February", wedding_year: "2027", client_category: "5 - 10 Lakh", potential: "High", potential_reason: "Wedding" }),
      categories: [{ name: "Bangles", seen: 3, bought: 1 }, { name: "Rings", seen: 2, bought: 0 }],
      stores: [{ name: "Bandra", n: 4 }, { name: "Andheri", n: 1 }], staff: [{ name: "Zzq Seller", n: 3 }],
      reasons: [{ name: "Price", n: 2 }, { name: "Design", n: 1 }], times: { n: 5, weekend: 4, morning: 0, afternoon: 1, evening: 4 },
      reached: [{ channel: "whatsapp", n: 4, ok: 3 }, { channel: "call", n: 1, ok: 1 }],
    });
    expect(rows).toMatchObject({
      Birthday: "28 December 1990 (in 12 days)", Anniversary: "2 November", Family: "2 other members in our records", "Referred by": "Zzq Ravi",
      Buys: "Bangles", "Looks at": "Bangles (3), Rings (2)", "Ticket size": "5 - 10 Lakh", Potential: "High (Wedding)", Occasion: "Bridal · Wedding February 2027",
      "Store visits": "Came 5 times, bought 2 times", "Usual store": "Bandra (4)", "Usually attended by": "Zzq Seller (3)", "Usually comes": "Evenings (after 5 pm), weekends",
      "Why not bought": "Price (2), Design", "Answers on": "WhatsApp (3 of 4)", "Beverage & snack": "Masala tea · Sugar: Less · Cookies",
    });
  });

  it("calls something a habit only when there is enough of it", () => {
    expect(flat({ ...empty, times: { n: 2, weekend: 2, morning: 0, afternoon: 0, evening: 2 } })).toEqual({});
    expect(flat({ ...empty, times: { n: 4, weekend: 2, morning: 2, afternoon: 1, evening: 1 } })).toEqual({});
    expect(flat({ ...empty, reached: [{ channel: "call", n: 5, ok: 0 }] })).toEqual({});
  });

  it("tags the kind of client, each with its reason", () => {
    expect(tags({ ...empty, came_days: 4, bought_days: 3, last_came_at: "2026-12-01T07:00:00Z", referrals: 2 })).toEqual(["Regular buyer", "Refers others"]);
    expect(tags({ ...empty, came_days: 3, last_came_at: "2025-06-01T07:00:00Z" })).toEqual(["Looks, not bought yet", "Not seen for over a year"]);
    expect(tags({ ...empty, do_not_call: true, journey: { ...empty.journey, calls: 8, calls_reached: 1 } })).toEqual(["Do not call", "Never came to the store", "Hard to reach by phone"]);
    expect(tags({ ...empty, facts: facts({ bridal: "Non bridal" }) })).toEqual([]);
    expect(tags({ ...empty, facts: facts({ bridal: "Bridal" }), birthday: { month: 1, day: 2, year: null } })).toEqual(["Bridal", "Birthday soon"]);
    expect(clientPersonaTags({ ...empty, came_days: 2 }, TODAY)[0]).toMatchObject({ why: "Came 2 times without buying" });
  });

  it("says on a closed entry how the visit ended and what was answered in it", () => {
    expect(timelineEntryFacts({ kind: "visit", outcome: "NO", purpose: "visit", answers: [
      { key: "beverage", label: "Beverage", value: "Masala tea" }, { key: "not_bought_reasons", label: "Why not bought", value: "Price" }, { key: "not_bought_reasons", label: "Why not bought", value: "Design" }] }))
      .toEqual([{ key: "result", label: "Result", value: "Did not buy" }, { key: "not_bought_reasons", label: "Why not bought", value: "Price, Design" }]);
    // Before migration 0569 an entry has no answers; a call's outcome is already its title.
    expect(timelineEntryFacts({ kind: "call", outcome: "Interested", purpose: "offer" })).toEqual([]);
  });
});
