import { describe, expect, it } from "vitest";
import { customerListFilterPayload, EMPTY_CUSTOMER_LIST_FILTERS, activeCustomerFilterCount } from "./list";
import { parseCustomerMasterPath, CUSTOMER_VERIFIED_PATH } from "./paths";
import {
  customerVerificationSource, customerVerifyFields, EMPTY_VERIFICATION_OVERVIEW_FILTERS, verificationOverviewPayload,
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
