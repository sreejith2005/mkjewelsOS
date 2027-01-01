import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { activeCustomerFilterCount, CUSTOMER_SOURCE_LABELS, customerListFilterPayload, EMPTY_CUSTOMER_LIST_FILTERS } from "./list";
import { customerListFiltersFromRequest } from "./request";
import { customerRuleParts } from "./savedFilters";

describe("standard sources (migration 0681)", () => {
  it("have the names the database has", () => {
    const sql = readFileSync(resolve(import.meta.dirname, "../../../../supabase/migrations/0681_client_sources.sql"), "utf8");
    const rows = sql.split("insert into customer.standard_sources")[1]!.split(";")[0]!;
    expect(Object.fromEntries([...rows.matchAll(/\('([a-z_]+)', '([^']+)', \d/g)].map((match) => [match[1], match[2]]))).toEqual(CUSTOMER_SOURCE_LABELS);
  });
  it("go to the server and come back the same", () => {
    const filters = { ...EMPTY_CUSTOMER_LIST_FILTERS, sources: ["exhibition"], anySources: ["invite", "calling"], sheets: ["zoho"] };
    const payload = customerListFilterPayload(filters);
    expect(payload).toMatchObject({ sources: ["exhibition"], any_sources: ["invite", "calling"], sheets: ["zoho"] });
    expect(customerListFiltersFromRequest(payload)).toEqual(filters);
    expect(activeCustomerFilterCount(filters)).toBe(3);
  });
  it("are said in a saved filter", () => {
    expect(customerRuleParts({ franchise: "all", sources: ["exhibition", "walk_in"], any_sources: ["calling"], sheets: ["zoho", "runo"] }, (key) => key))
      .toEqual(["Source: Exhibition or Store walk-in", "Any source: Calling", "In any of 2 sheets"]);
  });
});
