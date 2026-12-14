import { describe, expect, it } from "vitest";
import { customerTag, customerTags } from "./tags";

describe("customer tags", () => {
  it("puts client or lead first", () => {
    expect(customerTags("buyer", []).map((tag) => tag.label)).toEqual(["Client"]);
    expect(customerTags("lead", ["abroad"]).map((tag) => tag.label)).toEqual(["Lead", "Abroad"]);
    expect(customerTags("non-buyer", null)[0]).toMatchObject({ label: "Lead", tone: "lead" });
  });

  it("names every database tag and shows store names as written", () => {
    expect(customerTag("do_not_call")).toEqual({ key: "do_not_call", label: "Do not call", tone: "danger" });
    expect(customerTag("store:Bandra")).toEqual({ key: "store:Bandra", label: "Bandra", tone: "neutral" });
    expect(customerTag("something_new").label).toBe("something new");
  });

  it("names ticket sizes and the number problems", () => {
    expect(customerTag("tier:ROCKET")).toEqual({ key: "tier:ROCKET", label: "Rocket", tone: "tier_top" });
    expect(customerTag("tier:SILVER").tone).toBe("tier_base");
    expect(customerTag("tier:PLATINUM")).toMatchObject({ label: "Platinum", tone: "gold" });
    expect(customerTag("wrong_number").label).toBe("Wrong number");
    expect(customerTag("invalid_number").label).toBe("Invalid number");
    expect(customerTag("possible_duplicate").label).toBe("Possibly same person");
    expect(customerTag("do_not_contact").label).toBe("Do not contact");
  });
});

describe("probable buyers (migrations 0554, 0555)", () => {
  it("shows a lead marked a buyer elsewhere as a probable buyer, without the separate tag", () => {
    expect(customerTags("lead", ["marked_buyer", "abroad"]).map((tag) => tag.label)).toEqual(["Probable buyer", "Abroad"]);
    expect(customerTags("non-buyer", ["marked_buyer"]).map((tag) => tag.label)).toEqual(["Probable buyer"]);
  });
  it("keeps a client a client and a lead without marks a lead", () => {
    expect(customerTags("buyer", ["marked_buyer"]).map((tag) => tag.label)).toEqual(["Client", "Marked buyer elsewhere"]);
    expect(customerTags("lead", []).map((tag) => tag.label)).toEqual(["Lead"]);
  });
});
