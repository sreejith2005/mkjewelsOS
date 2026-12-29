import { describe, expect, it } from "vitest";
import { customerListFilterPayload, EMPTY_CUSTOMER_LIST_FILTERS } from "./list";
import { customerListFiltersFromRequest } from "./request";
import { customerCanSave, customerJoinedText, customerKeepOutExplain, customerKeptOutExplain, customerKeptOutText, customerRuleParts, customerSavedExplain, mergeCustomerRule } from "./savedFilters";

const label = (key: string) => key === "occupation" ? "Occupation" : key;
const preview = { clients: 163, bought: 2, all_clients: 128245, after: 128082, after_keeping_buyers: 128084, sensitive: false, dated: false };

describe("a saved filter with something on top", () => {
  it("joins a filter the rule does not have", () => {
    expect(mergeCustomerRule({ franchise: "all", data: [{ q: "zaveri" }] }, { franchise: "all", saved: ["x"], cities: ["Pune"], sort: "name" })).toEqual({ franchise: "all", data: [{ q: "zaveri" }], cities: ["Pune"] });
  });
  it("makes the same search narrower when places are switched off", () => {
    expect(mergeCustomerRule({ franchise: "all", data: [{ q: "zaveri" }] }, { data: [{ q: "zaveri", off: [{ place: "email" }] }] })).toEqual({ franchise: "all", data: [{ q: "zaveri", off: [{ place: "email" }] }] });
  });
  it("keeps the old rule whole when both ask the same thing differently, so nobody is added", () => {
    const rule = { franchise: "all", cities: ["Pune", "Nashik"] };
    expect(mergeCustomerRule(rule, { cities: ["Pune"] })).toEqual({ franchise: "all", cities: ["Pune"], all: [rule] });
    const search = { franchise: "all", data: [{ q: "zaveri" }] };
    expect(mergeCustomerRule(search, { data: [{ q: "doctor" }] })).toEqual({ franchise: "all", data: [{ q: "doctor" }], all: [search] });
  });
  it("joins conditions with and, and keeps the franchise", () => {
    expect(mergeCustomerRule({ franchise: "all", filter: { match: "any", items: [1] } }, { franchise: "f1", filter: { match: "all", items: [2] } }))
      .toEqual({ franchise: "f1", filter: { match: "all", items: [{ match: "any", items: [1] }, { match: "all", items: [2] }] } });
  });
});

it("offers to save only when something is asked", () => {
  expect(customerCanSave(customerListFilterPayload(EMPTY_CUSTOMER_LIST_FILTERS))).toBe(false);
  expect(customerCanSave({ franchise: "all", include_data_problems: true, sort: "name" })).toBe(false);
  expect(customerCanSave({ franchise: "all", q: "asha" })).toBe(true);
  expect(customerCanSave({ franchise: "f1" })).toBe(true);
  expect(customerCanSave({ saved_not: ["a"] })).toBe(true);
});

it("reads a request with saved filters back unchanged", () => {
  const filters = { ...EMPTY_CUSTOMER_LIST_FILTERS, saved: ["a", "b"], savedNot: ["c"], showKeptOut: true, inside: { any: [{ q: "x" }], none: [{ cities: ["Pune"] }] } };
  const request = customerListFilterPayload(filters);
  expect(request).toMatchObject({ saved: ["a", "b"], saved_not: ["c"], show_kept_out: true, any: [{ q: "x" }], none: [{ cities: ["Pune"] }] });
  expect(customerListFilterPayload(customerListFiltersFromRequest(request))).toEqual(request);
});

it("says what will happen, in plain words", () => {
  expect(customerSavedExplain(preview)).toBe("163 clients today. New clients that match will be added by themselves.");
  expect(customerKeepOutExplain(preview, false)).toBe("All clients goes from 1,28,245 to 1,28,082.");
  expect(customerKeepOutExplain(preview, true)).toContain("to 1,28,084.");
  expect(customerKeptOutText({ clients: 703, hidden: 0, filters: [{ id: "a", name: "A", clients: 600 }, { id: "b", name: "B", clients: 200 }] })).toBe("703 kept out");
  expect(customerKeptOutText({ clients: 0, hidden: 1, filters: [] })).toBe("Some kept out");
  expect(customerKeptOutText(undefined)).toBeNull();
  expect(customerKeptOutExplain({ clients: 703, hidden: 0, filters: [{ id: "a", name: "A", clients: 600 }, { id: "b", name: "B", clients: 200 }] })).toBe("703 clients from A, B are kept out of this list.");
  expect(customerJoinedText({ kind: "place", what: "Remark", source: "Walk-in form", clients: 12 })).toBe("12 clients joined through a new place: Remark, Walk-in form");
});

it("describes a rule, also searches inside it", () => {
  expect(customerRuleParts({ franchise: "f1", data: [{ q: "zaveri" }], filter: { match: "all", items: [{ field: "occupation", op: "is_any_of", value: ["Doctor"] }] }, none: [{ q: "asha" }] }, label, undefined, () => "Mumbai").join(" | "))
    .toMatch(/zaveri.*Occupation.*Doctor.*not \("asha"\).*Mumbai/);
});
