import { describe, expect, it } from "vitest";
import { customerListFilterPayload, EMPTY_CUSTOMER_LIST_FILTERS, activeCustomerFilterCount } from "./list";
import { parseCustomerMasterPath, CUSTOMER_VERIFIED_PATH } from "./paths";
import {
  filterTrustedSources, trustedSourceTitle,
  customerVerificationSource, customerVerifyFields, EMPTY_VERIFICATION_OVERVIEW_FILTERS, verificationOverviewPayload,
  uniqueFormChecks,
} from "./verification";

describe("customerVerifyFields (mirrors public.customer_verify, migration 0527)", () => {
  it("records name and number for the right person, plus what was ticked", () => {
    expect(customerVerifyFields("confirmed", ["dob", "anniversary"])).toEqual(["anniversary", "dob", "name", "phone"]);
  });
  it("never records the name when only the number was right", () => {
    expect(customerVerifyFields("partial", ["name", "address"])).toEqual(["address", "phone"]);
  });
  it("records nothing as confirmed when the check could not confirm or the number was wrong", () => {
    expect(customerVerifyFields("needs_check", ["dob"])).toEqual([]);
    expect(customerVerifyFields("wrong_number", ["name"])).toEqual([]);
  });
  it("leaves out the number for a customer without one, and unknown fields", () => {
    expect(customerVerifyFields("confirmed", ["shoe_size"], false)).toEqual(["name"]);
  });
});

describe("verification filters and labels", () => {
  it("sends the Client database filter only when chosen", () => {
    expect(customerListFilterPayload(EMPTY_CUSTOMER_LIST_FILTERS)).not.toHaveProperty("verification");
    expect(customerListFilterPayload({ ...EMPTY_CUSTOMER_LIST_FILTERS, verification: "checked" })).toMatchObject({ verification: "checked" });
    expect(activeCustomerFilterCount({ ...EMPTY_CUSTOMER_LIST_FILTERS, verification: "not_checked" })).toBe(1);
  });
  it("sends overview filters that are set, and dates only when complete", () => {
    expect(verificationOverviewPayload(EMPTY_VERIFICATION_OVERVIEW_FILTERS)).toEqual({ franchise: "all" });
    expect(verificationOverviewPayload({ ...EMPTY_VERIFICATION_OVERVIEW_FILTERS, method: "staff", from: "2026-12-01", to: "2026-12" }))
      .toEqual({ franchise: "all", method: "staff", from: "2026-12-01" });
  });
  it("says where a check came from", () => {
    expect(customerVerificationSource({ method: "trusted_source", source_label: "Billing software", by: null })).toBe("Trusted sheet: Billing software");
    expect(customerVerificationSource({ method: "employee", source_label: null, by: "Asha" })).toBe("Checked by Asha");
  });
  it("opens Verified data at its address", () => {
    expect(parseCustomerMasterPath(CUSTOMER_VERIFIED_PATH)).toEqual({ view: "verified" });
  });
});

describe("trusted sheet names (migration 0530)", () => {
  const tabs = [
    { label: "Source not recorded", sheet: "MK CENTRALIZED CLIENT DATABASE", tab: "MASTER DATABASE" },
    { label: "Source not recorded", sheet: "MK CENTRALIZED CLIENT DATABASE", tab: "NO NAME" },
    { label: "Walk-in dataset", sheet: "Walk-in sheet (Mumbai)", tab: "WALKIN DATASET" },
  ];
  it("names a tab by its own name, not the shared source name", () => {
    expect(trustedSourceTitle(tabs[0]!)).toBe("MASTER DATABASE");
    expect(trustedSourceTitle({ label: "Billing software", tab: null })).toBe("Billing software");
  });
  it("finds a tab by tab or spreadsheet words", () => {
    expect(filterTrustedSources(tabs, "master database").map((item) => item.tab)).toEqual(["MASTER DATABASE"]);
    expect(filterTrustedSources(tabs, "centralized")).toHaveLength(2);
    expect(filterTrustedSources(tabs, "")).toHaveLength(3);
  });
});

describe("checks recorded after a form (0623 simplification)", () => {
  it("records one check per customer and number, without merging different ones", () => {
    const a = { clientId: "c1", phone: "9198", outcome: "confirmed" as const, fields: [], note: "" };
    const b = { ...a, outcome: "partial" as const };
    const c = { ...a, phone: "9199" };
    expect(uniqueFormChecks([a, b, c])).toEqual([a, c]);
  });
});
