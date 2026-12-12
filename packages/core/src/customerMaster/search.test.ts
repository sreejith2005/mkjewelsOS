import { describe, expect, it } from "vitest";
import { customerListFilterPayload, EMPTY_CUSTOMER_LIST_FILTERS } from "./list";
import { customerSearchIndexBuilding, customerSearchLine, isCustomerLookup } from "./search";
import { customerTableRequest, EMPTY_CUSTOMER_TABLE_STATE } from "./table";

describe("universal search", () => {
  it("treats codes and phone numbers as lookups and anything else as words", () => {
    expect(isCustomerLookup("MKC-100001")).toBe(true);
    expect(isCustomerLookup("mkf-2001")).toBe(true);
    expect(isCustomerLookup("+91 98200 54101")).toBe(true);
    expect(isCustomerLookup("9820")).toBe(false);
    expect(isCustomerLookup("Ulhasnagar camp 3")).toBe(false);
  });

  it("sends the scope and close spellings only with a search", () => {
    expect(customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, query: "doctor", searchScope: "earlier", searchPossible: true }))
      .toMatchObject({ q: "doctor", search_scopes: ["earlier"], search_possible: true });
    expect(customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, searchScope: "earlier" })).not.toHaveProperty("search_scopes");
    expect(customerTableRequest({ ...EMPTY_CUSTOMER_TABLE_STATE, query: "doctor", searchScope: "event" }, 0)).toMatchObject({ q: "doctor", search_scopes: ["event"] });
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
