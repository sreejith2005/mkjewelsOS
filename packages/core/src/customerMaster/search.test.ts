import { describe, expect, it } from "vitest";
import { activeCustomerFilterCount, customerListFilterPayload, EMPTY_CUSTOMER_LIST_FILTERS } from "./list";
import { customerDataTermKey, customerDataTermLabel, customerDataTermPayload, customerSearchIndexBuilding, customerSearchLine, isCustomerLookup } from "./search";
import { customerTableRequest, EMPTY_CUSTOMER_TABLE_STATE } from "./table";

describe("customer search", () => {
  it("treats codes and phone numbers as lookups and anything else as words", () => {
    expect(isCustomerLookup("MKC-100001")).toBe(true);
    expect(isCustomerLookup("+91 98200 54101")).toBe(true);
    expect(isCustomerLookup("9820")).toBe(false);
    expect(isCustomerLookup("Ulhasnagar camp 3")).toBe(false);
  });

  it("sends data search terms and the scope; the people search stays the plain query", () => {
    const terms = [{ mode: "like" as const, q: " ul ", exclude: ["ulwe"] }, { mode: "value" as const, q: "Thane", value: "place:thane", label: "Thane" }];
    expect(customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, query: "asha", dataTerms: terms, searchScope: "earlier" }))
      .toMatchObject({ q: "asha", data: [{ q: "ul", exclude: ["ulwe"] }, { mode: "value", value: "place:thane" }], search_scopes: ["earlier"] });
    expect(customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, searchScope: "earlier" })).not.toHaveProperty("search_scopes");
    expect(customerTableRequest({ ...EMPTY_CUSTOMER_TABLE_STATE, dataTerms: [{ mode: "word", q: "doctor" }], searchScope: "event" }, 0))
      .toMatchObject({ data: [{ q: "doctor", mode: "word" }], search_scopes: ["event"] });
    expect(activeCustomerFilterCount({ ...EMPTY_CUSTOMER_LIST_FILTERS, dataTerms: terms })).toBe(1);
  });

  it("names and keys terms", () => {
    expect(customerDataTermLabel({ mode: "like", q: "ul", exclude: ["ulwe"] })).toBe('Like "ul" (1 left out)');
    expect(customerDataTermLabel({ mode: "like", q: "ulhasnagar", similar: false })).toBe('Like "ulhasnagar", exact spellings');
    expect(customerDataTermKey({ mode: "like", q: " UL " })).toBe(customerDataTermKey({ mode: "like", q: "ul" }));
    expect(customerDataTermPayload({ mode: "like", q: "ul", similar: false })).toEqual({ q: "ul", similar: false });
  });

  it("writes a reason as one readable line", () => {
    expect(customerSearchLine({ scope: "earlier", field: "City", value: "ZEDTOWN", source: "Walk-in", at: null })).toBe("Earlier city: ZEDTOWN (Walk-in)");
    expect(customerSearchLine({ scope: "remark", field: "Note", value: "call later", source: null, at: null })).toBe("Note: call later");
  });

  it("knows when the first build is still running", () => {
    expect(customerSearchIndexBuilding({ total: 10, left: 3, done_at: null, words_at: null })).toBe(true);
    expect(customerSearchIndexBuilding({ total: 10, left: 0, done_at: "2026-12-12", words_at: null })).toBe(false);
  });
});

describe("data problems (0544)", () => {
  it("are sent only when asked for and named in words", async () => {
    const { customerDataProblemText } = await import("./list");
    expect(customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, query: "asha" })).not.toHaveProperty("include_data_problems");
    expect(customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, includeDataProblems: true })).toMatchObject({ include_data_problems: true });
    expect(customerDataProblemText(["wrong_number", "staff"])).toBe("Wrong number (wrong person), Staff");
    expect(customerDataProblemText(["wrong_number"], "main")).toBeNull();
    expect(customerDataProblemText([])).toBeNull();
  });
});
