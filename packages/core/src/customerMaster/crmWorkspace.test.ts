import { describe, expect, it } from "vitest";
import {
  CRM_LIFECYCLE_DRILLS, GIFT_MAX_COUNT, REFERRAL_MAX_ROWS, isUnknownVisitStatus, knownVisitStatuses, normalizeCertificate,
  normalizeVisitStatus, notBoughtAgeBucket, referralRowProblems, validateGiftEntry, visitStatusClasses,
} from "./crmWorkspace";

describe("CRM visit status classes (legacy dashboard parity, migration 0513)", () => {
  it("reads any spelling of a status", () => {
    expect(normalizeVisitStatus(" order pickup and buying-new product ")).toBe("ORDER_PICKUP_AND_BUYING_NEW_PRODUCT");
    expect(normalizeVisitStatus("Not Bought")).toBe("NOT_BOUGHT");
    expect(normalizeVisitStatus(null)).toBe("");
  });

  it("counts the bought statuses the legacy dashboard counts", () => {
    for (const status of ["YES", "YES_AND_ORDER_PLACED", "ORDER_PICKUP_AND_BUYING_NEW_PRODUCT", "REPAIR_PICKUP_AND_BUYING_NEW_PRODUCT", "REPAIR_PLACED_AND_BUYING_NEW_PRODUCT"]) {
      expect(visitStatusClasses(status)).toContain("bought");
    }
    // Legacy quirk kept on purpose: an order placed while buying is an order and an upsale, not a purchase.
    expect(visitStatusClasses("ORDER_PLACED_AND_BUYING_NEW_PRODUCT")).toEqual(["order_placed", "upsale"]);
  });

  it("puts a combination status in every class it belongs to", () => {
    expect(visitStatusClasses("ORDER_PICKUP_AND_BUYING_NEW_PRODUCT")).toEqual(["bought", "order_pickup", "upsale"]);
    expect(visitStatusClasses("YES_AND_ORDER_PLACED")).toEqual(["bought", "order_placed"]);
    expect(visitStatusClasses("REPAIR_PLACED_AND_MAKING_NEW_ORDER")).toEqual(["repair_placed", "upsale"]);
  });

  it("recognises the four Not Bought spellings and nothing else as Not Bought", () => {
    for (const status of ["NO", "NOT_BOUGHT", "not bought any product", "CLIENT_NOT_BOUGHT_ANY_PRODUCT"]) expect(visitStatusClasses(status)).toEqual(["not_bought"]);
    expect(visitStatusClasses("NOT INTERESTED")).toEqual([]);
  });

  it("keeps neutral statuses out of the unclassified count and flags the rest", () => {
    expect(isUnknownVisitStatus("Store visit")).toBe(false);
    expect(isUnknownVisitStatus("PRODUCT_EXCHANGE")).toBe(false);
    expect(isUnknownVisitStatus("")).toBe(false);
    expect(isUnknownVisitStatus("MAYBE LATER")).toBe(true);
    expect(knownVisitStatuses()).toContain("PRICE_CALCULATION");
  });
});

describe("Not Bought ageing", () => {
  it("puts an open visit in one India-day bucket", () => {
    expect(notBoughtAgeBucket(0)).toBe("d0to30");
    expect(notBoughtAgeBucket(30)).toBe("d0to30");
    expect(notBoughtAgeBucket(31)).toBe("d31to60");
    expect(notBoughtAgeBucket(60)).toBe("d31to60");
    expect(notBoughtAgeBucket(61)).toBe("d61to90");
    expect(notBoughtAgeBucket(90)).toBe("d61to90");
    expect(notBoughtAgeBucket(91)).toBe("d90plus");
    expect(notBoughtAgeBucket(-3)).toBe("d0to30");
  });

  it("names the drill-downs the database accepts", () => {
    expect(CRM_LIFECYCLE_DRILLS).toEqual(["open_today", "open_total", "converted", "cohort", "repeat_buyers", "age_d0to30", "age_d31to60", "age_d61to90", "age_d90plus"]);
  });
});

describe("gift entries", () => {
  const entry = { clientName: "Asha", phone: "98200 12345", salespersonId: "s", branchId: "b", amount: "1500", certificates: ["gc 001"] };

  it("normalises a certificate number the way the database keys it", () => {
    expect(normalizeCertificate(" gc 0 01 ")).toBe("GC001");
  });

  it("accepts a complete entry and an amount of zero", () => {
    expect(validateGiftEntry(entry)).toEqual([]);
    expect(validateGiftEntry({ ...entry, amount: "0" })).toEqual([]);
  });

  it("refuses repeats within one entry, blanks, a negative amount and too many gifts", () => {
    expect(validateGiftEntry({ ...entry, certificates: ["GC 1", "gc1"] })).toContain("Certificate GC1 is entered twice.");
    expect(validateGiftEntry({ ...entry, certificates: [] })).toContain(`Give between 1 and ${GIFT_MAX_COUNT} gifts.`);
    expect(validateGiftEntry({ ...entry, certificates: Array.from({ length: GIFT_MAX_COUNT + 1 }, (_, at) => `C${at}`) })).toContain(`Give between 1 and ${GIFT_MAX_COUNT} gifts.`);
    expect(validateGiftEntry({ ...entry, amount: "-1" })).toContain("The amount must be zero or more.");
    expect(validateGiftEntry({ ...entry, phone: "123" })).toContain("Enter a valid phone number.");
  });
});

describe("referrals", () => {
  it("ignores blank rows and needs at least one", () => {
    expect(referralRowProblems([{ name: "", phone: "" }])).toEqual(["Add at least one referral."]);
    expect(referralRowProblems([{ name: "Ravi", phone: "9820012345" }, { name: " ", phone: "" }])).toEqual([]);
  });

  it("checks each filled row and the 20-row limit", () => {
    expect(referralRowProblems([{ name: "", phone: "9820012345" }])).toEqual(["Enter the name of referral 1."]);
    expect(referralRowProblems([{ name: "Ravi", phone: "12" }])).toEqual(["Enter a valid phone number for referral 1."]);
    const many = Array.from({ length: REFERRAL_MAX_ROWS + 1 }, () => ({ name: "Ravi", phone: "9820012345" }));
    expect(referralRowProblems(many)).toContain(`Add up to ${REFERRAL_MAX_ROWS} referrals at a time.`);
  });
});
