import { describe, expect, it } from "vitest";
import { customerListFilterPayload, EMPTY_CUSTOMER_LIST_FILTERS, type CustomerListFilters } from "./list";
import { customerListFiltersFromRequest } from "./request";
import type { CustomerDataTerm } from "./search";
import {
  customerPlaceOn, customerPlacePartlyOff, customerSearchOffCount, customerSearchOffSummary, withAllCustomerPlaces, withCustomerPlace, withCustomerPlaceSource, withCustomerPlaceText, withOnlyCustomerPlace,
  type CustomerFoundLine,
} from "./searchPlaces";

const line = (place: string, label: string, sources: string[], term = 0): CustomerFoundLine => ({ term, place, label, clients: 5, only: 2, on: true, sources: sources.map((source) => ({ source, clients: 3, only: 1, on: true })) });
const lines = [line("exhibition_called", "Exhibition they were called for", ["Runo calling"]), line("email", "Email", ["On the profile", "Runo calling"]), line("name", "Name", ["Zoho"])];
const terms: CustomerDataTerm[] = [{ mode: "like", q: "expo" }];
const texts = [{ text: "expo", written: "EXPO", clients: 4 }, { text: "expo 2025", written: "Expo 2025", clients: 1 }];

describe("switching places off", () => {
  it("keeps the switch on its own term, sends it, and takes it back", () => {
    const two: CustomerDataTerm[] = [...terms, { mode: "like", q: "stall" }];
    const off = withCustomerPlace(two, { ...lines[1]!, term: 1 }, false);
    expect(off[0]!.off).toBeUndefined();
    expect(customerPlaceOn(off[1], { place: "email" })).toBe(false); expect(customerPlaceOn(off[0], { place: "email" })).toBe(true);
    expect(customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, dataTerms: off }).data).toEqual([{ q: "expo" }, { q: "stall", off: [{ place: "email", label: "Email" }] }]);
    expect(withCustomerPlace(off, { ...lines[1]!, term: 1 }, true)).toEqual(two);
  });

  it("one sheet off is part of the place; from a place that is off, only the sheet switched on comes back", () => {
    const part = withCustomerPlaceSource(terms, lines[1]!, "Runo calling", false);
    expect(customerPlacePartlyOff(part[0], { place: "email" })).toBe(true); expect(customerPlaceOn(part[0], { place: "email" })).toBe(true);
    const back = withCustomerPlaceSource(withCustomerPlace(terms, lines[1]!, false), lines[1]!, "On the profile", true);
    expect(back[0]!.off).toEqual([{ place: "email", label: "Email", source: "Runo calling" }]);
  });

  it("one text off; all of them off is the sheet off; one switched on again leaves the others off", () => {
    const one = withCustomerPlaceText(terms, lines[0]!, "Runo calling", texts, "expo 2025", false);
    expect(one[0]!.off).toEqual([{ place: "exhibition_called", label: "Exhibition they were called for", source: "Runo calling", text: "expo 2025", written: "Expo 2025" }]);
    expect(customerPlacePartlyOff(one[0], { place: "exhibition_called", source: "Runo calling" })).toBe(true);
    const both = withCustomerPlaceText(one, lines[0]!, "Runo calling", texts, "expo", false);
    expect(both[0]!.off).toEqual([{ place: "exhibition_called", label: "Exhibition they were called for", source: "Runo calling" }]);
    expect(withCustomerPlaceText(both, lines[0]!, "Runo calling", texts, "expo", true)[0]!.off).toEqual(one[0]!.off);
    expect(withCustomerPlaceText(one, lines[0]!, "Runo calling", texts, "expo 2025", true)).toEqual(terms);
  });

  it("Only this, all off and all on", () => {
    expect(withOnlyCustomerPlace(terms, lines, lines[1]!)[0]!.off!.map((off) => off.place)).toEqual(["exhibition_called", "name"]);
    expect(withOnlyCustomerPlace(terms, lines, lines[1]!, "Runo calling")[0]!.off).toContainEqual({ place: "email", label: "Email", source: "On the profile" });
    expect(withOnlyCustomerPlace([...terms, { mode: "like", q: "stall" }], [...lines, line("name", "Name", [], 1)], lines[0]!)[1]!.off).toEqual([{ place: "name", label: "Name" }]);
    const none = withAllCustomerPlaces(terms, lines, false);
    expect(customerSearchOffCount(none)).toBe(3); expect(withAllCustomerPlaces(none, lines, true)).toEqual(terms);
  });

  it("names what was off for a file", () => {
    expect(customerSearchOffSummary(terms)).toBeNull();
    const off = withCustomerPlaceText(withCustomerPlace(terms, lines[1]!, false), lines[0]!, "Runo calling", texts, "expo 2025", false);
    expect(customerSearchOffSummary(off)).toBe('Email, Exhibition they were called for (Runo calling: "Expo 2025")');
    expect(customerSearchOffSummary([...off, { mode: "like", q: "stall" }])).toMatch(/^expo · Broad: Email/);
  });
});

describe("a stored request read back", () => {
  it("gives the same request again, whatever was chosen", () => {
    const filters: CustomerListFilters = {
      ...EMPTY_CUSTOMER_LIST_FILTERS, query: "asha", segment: "buyer", clientsOnly: true, lifecycleStage: "visited", city: "Zqcity", community: "Zq", firstSource: "runo", contact: "not_90", followUpDue: true, franchise: "all",
      dataProblem: "staff", verification: "checked", includeDataProblems: true, sort: "best", searchScope: "sheet", searchStrength: "exact",
      dataTerms: [{ mode: "value", q: "CA", value: "occupation:ca", label: "Chartered Accountant", topic: "occupation", match: "close", leftOut: true, off: [{ place: "name", label: "Name", source: "Zoho" }] },
        { mode: "like", q: "expo", exclude: ["expos"], include: ["exp"], similar: false, match: "broad" }, { mode: "word", q: "one" }],
      filter: { id: "root", match: "any", items: [{ id: "a", field: "city", op: "is", value: ["place:x"] }, { id: "b", match: "all", items: [{ id: "c", field: "address", op: "contains", value: "road" }] }] },
    };
    const wire = customerListFilterPayload(filters);
    expect(customerListFilterPayload(customerListFiltersFromRequest(wire))).toEqual(wire);
    const columns = customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, columnSort: [{ field: "city", dir: "desc" }], contact: "within_30" });
    expect(customerListFilterPayload(customerListFiltersFromRequest(columns))).toEqual(columns);
  });

  it("an empty or unreadable request is everyone, never an error", () => {
    expect(customerListFiltersFromRequest({})).toEqual(EMPTY_CUSTOMER_LIST_FILTERS);
    expect(customerListFiltersFromRequest({ data: [1, {}, { q: "" }], filter: "x", segment: "zz", sort: 4, data_problems: ["nope"] })).toEqual(EMPTY_CUSTOMER_LIST_FILTERS);
  });
});
