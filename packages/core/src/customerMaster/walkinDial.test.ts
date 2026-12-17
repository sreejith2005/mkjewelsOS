import { describe, expect, it } from "vitest";
import { dialDigits, dialKnown, dialMatch, dialPerson, dialPhoneParts, dialQuery, dialResults, dialValidMobile, type DialPage, type DialPerson } from "./walkinDial";
import type { CustomerListRow } from "./list";

const person = (phone: string | null, extra: Partial<DialPerson> = {}): DialPerson =>
  ({ client_code: `MKV-${phone}`, name: "Zzq Test", phone, place: null, type: "Lead", last_contacted_at: null, franchise: null, ...extra });
const page = (digits: string, people: DialPerson[], total = people.length): DialPage => ({ digits, people, total, loaded: people.length });

describe("New walk-in dialer rules", () => {
  it("reads a number however it was typed or pasted", () => {
    for (const text of ["9820053101", "+91 98200 53101", "919820053101", "09820053101", "0091 9820053101", "98200-53101"]) expect(dialDigits(text)).toBe("9820053101");
    expect(dialDigits("91820")).toBe("91820");
    expect(dialDigits("98200531019")).toBe("9820053101");
    expect(dialDigits("abc")).toBe("");
  });

  it("asks with the country code, from which the server sees at least 5 digits", () => {
    expect(dialQuery("808")).toBe("+91808");
    expect(dialQuery("808").replace(/\D/g, "").length).toBeGreaterThanOrEqual(5);
    expect(["9820053101", "5820053101", "982005310"].map(dialValidMobile)).toEqual([true, false, false]);
  });

  it("matches first digits, not digits in the middle", () => {
    expect(dialMatch("918080312345", "80803")).toBe("starts");
    expect(dialMatch("918080312345", "8080312345")).toBe("exact");
    expect(dialMatch("919191808030", "80803")).toBeNull();
    expect(dialMatch("919820053101", "80803")).toBe("other");
    expect(dialMatch("••••••2345", "80803")).toBe("hidden");
  });

  it("puts the best match first and leaves out people who do not match", () => {
    const rows = dialResults([person("919820053101"), person("918080399999"), person("919191808030"), person("918080312345")], "80803");
    expect(rows.map((row) => [row.phone, row.match])).toEqual([["918080399999", "starts"], ["918080312345", "starts"], ["919820053101", "other"]]);
  });

  it("narrows without asking again only when everyone is loaded and every number is seen", () => {
    const all = page("808", [person("918080312345"), person("918081100000")]);
    expect(dialKnown(new Map([["808", all]]), "8080")).toMatchObject({ total: 1, people: [{ phone: "918080312345" }] });
    expect(dialKnown(new Map([["808", all]]), "808")).toBe(all);
    expect(dialKnown(new Map([["808", page("808", [person("918080312345")], 90)]]), "8080")).toBeNull();
    expect(dialKnown(new Map([["808", page("808", [person("••••••2345")])]]), "8080")).toBeNull();
    expect(dialKnown(new Map([["808", page("808", [person("918080312345"), person("919820053101")])]]), "8080")).toBeNull();
    expect(dialKnown(new Map([["809", all]]), "8080")).toBeNull();
    // Nobody at 8 says nothing about 808: a database without 0579 does not read one digit.
    expect(dialKnown(new Map([["8", page("8", [])]]), "808")).toBeNull();
    // Nobody at 808 means nobody at 8080.
    expect(dialKnown(new Map([["808", page("808", [])]]), "8080")).toMatchObject({ total: 0, people: [] });
  });

  it("marks the typed digits and never opens a hidden number", () => {
    expect(dialPhoneParts("918080312345", "80803")).toEqual({ typed: "80803", rest: " 12345" });
    expect(dialPhoneParts("918080312345", "8080312")).toEqual({ typed: "80803 12", rest: "345" });
    expect(dialPhoneParts("••••••2345", "80803")).toBeNull();
  });

  it("reads a client list row", () => {
    const row = { client_code: "MKV-1", primary_name: "Zzq", primary_phone: "918080312345", segment: "lead", tags: ["marked_buyer"], city: "Mumbai", last_contacted_at: null } as unknown as CustomerListRow;
    expect(dialPerson(row)).toMatchObject({ type: "Probable buyer", place: "Mumbai" });
    // The number that matched, when it is not the main one (0579).
    expect(dialPerson({ ...row, matched_phone: "919920099200" }).phone).toBe("919920099200");
  });
});
