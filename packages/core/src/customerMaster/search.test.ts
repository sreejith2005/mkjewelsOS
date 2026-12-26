import { describe, expect, it } from "vitest";
import { activeCustomerFilterCount, customerDataTermsPatch, customerListFilterPayload, EMPTY_CUSTOMER_LIST_FILTERS } from "./list";
import {
  customerDataTermKey, customerDataTermLabel, customerDataTermPayload, customerSearchIndexBuilding, customerSearchLeftOutText, customerSearchLine, customerSearchParts, isCustomerLookup,
  withCustomerSearchTopic, type CustomerSearchWhyLine,
} from "./search";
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
    expect(customerDataTermLabel({ mode: "like", q: "ul", exclude: ["ulwe"] })).toBe("ul (1 left out) · Broad");
    expect(customerDataTermLabel({ mode: "like", q: "ulhasnagar", similar: false })).toBe("ulhasnagar · Broad · no similar spellings");
    expect(customerDataTermLabel({ mode: "like", q: "jewellers", topic: "occupation", match: "close" })).toBe("jewellers · Occupation · Close");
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

describe("edit summary (0545)", () => {
  it("says what each change does", async () => {
    const { customerEditSummary } = await import("./edits");
    const form = { client_code: "MKC-1", version: 0, can_edit_identity: true, name: "Rina", names: [], phones: [{ phone: "9198", kind: "primary" as const }],
      segment: "lead", segment_correction: null, billing_purchase: false, buyer_marks: [],
      fields: [{ key: "city", label: "City", card: "Address", type: "text" as const, domain: "place", choose: true, multi: false, sensitive: false, value: "Thane", code: "place:thane", sheet_value: null, correction: null }] };
    expect(customerEditSummary(form, [{ type: "field", key: "city", value: "Ulhasnagar", code: "place:ulhasnagar" }, { type: "field", key: "city", value: null },
      { type: "segment", value: "buyer" }, { type: "segment", value: null }, { type: "name", value: "Reena" }])).toEqual([
      { label: "City", from: "Thane", to: "Ulhasnagar" }, { label: "City", from: "Thane", to: "Cleared" },
      { label: "Client or lead", from: "Lead", to: "Client" }, { label: "Client or lead", from: "Lead", to: "As the billing data says" },
      { label: "Name", from: "Rina", to: "Reena" },
    ]);
  });
});

describe("what a term is about, how strict, and its proof (0638)", () => {
  it("sends the topic, the match, ticked short spellings and those added back", () => {
    expect(customerDataTermPayload({ mode: "like", q: "ca", topic: "occupation", match: "close", leftOut: true })).toEqual({ q: "ca", topic: "occupation", match: "close", left_out: true });
    expect(customerDataTermPayload({ mode: "like", q: "thane", include: ["thank"], leftOut: true })).toEqual({ q: "thane", include: ["thank"] });
    expect(customerDataTermPayload({ mode: "value", q: "Accounts", value: "occupation:accounts-and-finance", topic: "occupation", match: "close" }))
      .toEqual({ mode: "value", value: "occupation:accounts-and-finance", topic: "occupation", match: "close" });
  });

  it("choosing what to look for makes Broad Close, and leaves the person's own choice", () => {
    expect(withCustomerSearchTopic({}, "occupation")).toEqual({ topic: "occupation", match: "close" });
    expect(withCustomerSearchTopic({ match: "exact" }, "place")).toEqual({ topic: "place", match: "exact" });
    expect(withCustomerSearchTopic({ topic: "place", match: "close" }, "")).toEqual({ match: "close" });
  });

  it("the same word looked for as something else is another term", () => {
    expect(customerDataTermKey({ mode: "like", q: "ca" })).not.toBe(customerDataTermKey({ mode: "like", q: "ca", topic: "occupation" }));
    expect(customerDataTermKey({ mode: "like", q: "ca" })).toBe(customerDataTermKey({ mode: "like", q: "CA", match: "broad" }));
  });

  it("a data search sorts by best match while it is on, and its filters go with it", () => {
    const terms = [{ mode: "like" as const, q: "pune" }];
    const on = { ...EMPTY_CUSTOMER_LIST_FILTERS, ...customerDataTermsPatch(EMPTY_CUSTOMER_LIST_FILTERS, terms), searchStrength: "spelling" as const };
    expect(customerListFilterPayload(on)).toMatchObject({ sort: "best", search_strengths: ["spelling"] });
    expect(customerDataTermsPatch({ ...on, sort: "name" }, [...terms, { mode: "like", q: "nashik" }])).not.toHaveProperty("sort");
    const off = { ...on, ...customerDataTermsPatch(on, []) };
    expect(customerListFilterPayload(off)).toEqual({ franchise: "all" });
    expect(customerTableRequest({ ...EMPTY_CUSTOMER_TABLE_STATE, dataTerms: terms, searchStrength: "exact" }, 0)).toMatchObject({ search_strengths: ["exact"] });
  });

  const line = (patch: Partial<CustomerSearchWhyLine>): CustomerSearchWhyLine => ({ scope: "current", field: "City", value: "AHMEDNAGAR", source: "Walk-in form", at: null, how: "written", strength: "exact", of: "Ahmednagar", ...patch });
  it("says in plain words how each kind of match was made", () => {
    expect(customerSearchLine(line({}))).toBe("City: AHMEDNAGAR (Walk-in form)");
    expect(customerSearchLine(line({ field: "Address", value: "Savedi Road AHMADNAGAR", how: "spelling" }))).toBe("Address: Savedi Road AHMADNAGAR · spelling of Ahmednagar (Walk-in form)");
    expect(customerSearchLine(line({ value: "AHILYANAGAR", how: "another_name" }))).toBe("City: AHILYANAGAR · another name of Ahmednagar (Walk-in form)");
    expect(customerSearchLine(line({ value: "Shirdi", how: "within", of_kind: "district", source: null }))).toBe("City: Shirdi · in Ahmednagar district");
    expect(customerSearchLine(line({ field: "Pincode", value: "414001", how: "pin", source: null }))).toBe("Pincode: 414001 · Ahmednagar");
    expect(customerSearchLine(line({ field: "District", value: "Ahmednagar", worked_out: true, via: { field: "Pincode", value: "414001" }, source: "Master sheet" }))).toBe("District: Ahmednagar · worked out from pincode 414001 (Master sheet)");
    expect(customerSearchLine(line({ field: "District", value: "Ahmednagar", worked_out: true, via: null, source: null }))).toBe("District: Ahmednagar · worked out by clean-up");
    expect(customerSearchLine(line({ scope: "earlier", field: "Other name", value: "ABC AHMEDNAGAR", source: "Exhibition sheet" }))).toBe("Other name: ABC AHMEDNAGAR (Exhibition sheet)");
  });

  it("cuts the value at its marks, counted in characters", () => {
    expect(customerSearchParts({ value: "…😀 near Ahmednagar station", marks: [[8, 10]] })).toEqual([{ text: "…😀 near ", hit: false }, { text: "Ahmednagar", hit: true }, { text: " station", hit: false }]);
    expect(customerSearchParts({ value: "<b>x</b>", marks: [] })).toEqual([{ text: "<b>x</b>", hit: false }]);
    expect(customerSearchParts({ value: "abc", marks: [[9, 2]] })).toEqual([{ text: "abc", hit: false }]);
  });

  it("says how many were left out and why", () => {
    expect(customerSearchLeftOutText({ total: 420, only: { place: 420 } })).toBe("420 left out: the word is only in an address or place.");
    expect(customerSearchLeftOutText({ total: 500, only: { place: 420, source: 50 } })).toBe("500 left out: the word is not in a field for this (420 only in an address or place, 50 only in how they came).");
    expect(customerSearchLeftOutText({ total: 0, only: {} })).toBeNull();
  });
});
