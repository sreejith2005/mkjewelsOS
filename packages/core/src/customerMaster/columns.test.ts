import { describe, expect, it } from "vitest";
import {
  customerColumnChoices, customerColumnRange, customerColumns, customerColumnText, CUSTOMER_MAX_CHOSEN_COLUMNS, customerGroupTick, moveCustomerColumn, saveCustomerColumnSet, setCustomerColumns, withFixedCustomerColumns,
} from "./columns";
import { customerFilterText, withoutCustomerFilterItem, type CustomerFilterGroup, type CustomerTableField } from "./table";
import { customerListFilterPayload, customerTableListFilters, EMPTY_CUSTOMER_LIST_FILTERS, activeCustomerFilterCount } from "./list";
import { EMPTY_CUSTOMER_TABLE_STATE } from "./table";

const field = (key: string, card: string): CustomerTableField => ({ key, label: key, card, type: "text", filterable: true, sortable: true });
const fields = [field("name", "Customer"), field("phone", "Customer"), field("segment", "Customer"), field("city", "Address"), field("flat", "Other details"), field("occupation", "Personal"), field("store", "Store and sales")];

describe("choosing client columns", () => {
  it("keeps name and phone out of the choice and first in every request", () => {
    expect(customerColumns(["phone", "city", "city", "name", "gone"], new Set(["city", "phone", "name"]))).toEqual(["city"]);
    expect(withFixedCustomerColumns(["city", "phone"])).toEqual(["name", "phone", "city"]);
    expect(customerColumns(Array.from({ length: 400 }, (_, index) => `f${index}`))).toHaveLength(CUSTOMER_MAX_CHOSEN_COLUMNS);
  });

  it("offers ready sets, and all with data only once it is known", () => {
    const by = (counts: Parameters<typeof customerColumnChoices>[1]) => Object.fromEntries(customerColumnChoices(fields, counts).map((set) => [set.id, set.columns]));
    expect(by(null).data).toBeNull();
    expect(by({ total: 9, counts: { city: 4, store: 0, name: 9 } }).data).toEqual(["city"]);
    expect(by(null).basic).toEqual(["segment", "city"]);
    expect(by(null).address).toEqual(["city", "flat"]);
    expect(by(null).all).toEqual(["segment", "city", "flat", "occupation", "store"]);
  });

  it("ticks groups, ranges and moves", () => {
    expect(["all", "some", "none"].map((_, index) => customerGroupTick([["a", "b"], ["a"], []][index]!, ["a", "b"]))).toEqual(["all", "some", "none"]);
    expect(setCustomerColumns(["c", "a"], ["a", "b"], true)).toEqual(["c", "a", "b"]);
    expect(setCustomerColumns(["c", "a"], ["a", "b"], false)).toEqual(["c"]);
    expect(customerColumnRange(["a", "b", "c", "d"], "d", "b")).toEqual(["b", "c", "d"]);
    expect(moveCustomerColumn(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveCustomerColumn(["a", "b", "c"], "a", 9)).toEqual(["b", "c", "a"]);
  });

  it("replaces a set of the same name", () => {
    expect(saveCustomerColumnSet([{ name: "Diwali", columns: ["city"] }], { name: " diwali ", columns: ["name", "store"] })).toEqual([{ name: "diwali", columns: ["store"] }]);
  });

  it("writes cells in words", () => {
    expect(customerColumnText({ key: "other_phones", type: "list" }, "other_phones", ["919820054001"])).toMatch(/98200 ?54001/);
    expect(customerColumnText({ key: "data_problems", type: "list" }, "data_problems", ["staff"])).toBe("Staff");
    expect(customerColumnText(undefined, "store", null)).toBe("");
  });
});

describe("one request for the list and its exports", () => {
  const filter: CustomerFilterGroup = { id: "root", match: "all", items: [
    { id: "1", field: "city", op: "is_any_of", value: ["place:mumbai", "Pune", "Surat"] }, { id: "2", field: "store", op: "is_empty", value: null }, { id: "3", field: "dob", op: "in_last_days", value: "30" },
    { id: "4", match: "any", items: [{ id: "5", field: "store", op: "contains", value: "Ban" }, { id: "6", field: "city", op: "is_any_of", value: [] }] },
  ] };

  it("sends conditions and column sorts beside the list's own filters", () => {
    const payload = customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, city: "Pune", sort: "best", columnSort: [{ field: "store", dir: "desc" }], filter });
    expect(payload.cities).toEqual(["Pune"]);
    expect(payload.sort).toEqual([{ field: "store", dir: "desc" }]);
    expect((payload.filter as { items: unknown[] }).items).toHaveLength(4);
    expect(customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, filter: { id: "root", match: "all", items: [] } })).toEqual({ franchise: "all" });
    expect(activeCustomerFilterCount({ ...EMPTY_CUSTOMER_LIST_FILTERS, filter })).toBe(4);
  });

  it("says each condition in words and takes one off", () => {
    const words = filter.items.map((item) => customerFilterText(item, (key) => key.toUpperCase()));
    expect(words).toEqual(["CITY is any of mumbai, Pune +1", "STORE: is empty", "DOB in the last 30 days", "STORE contains Ban"]);
    expect(withoutCustomerFilterItem(filter, "4").items).toHaveLength(3);
    expect((withoutCustomerFilterItem(filter, "5").items[3] as CustomerFilterGroup).items).toHaveLength(1);
  });

  it("turns a Query Studio request into the same filters", () => {
    expect(customerListFilterPayload(customerTableListFilters({ ...EMPTY_CUSTOMER_TABLE_STATE, filter, sort: [] }))).toMatchObject({ sort: [], franchise: "all" });
  });
});
