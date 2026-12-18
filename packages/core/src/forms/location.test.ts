import { describe, expect, it } from "vitest";
import { clearDependentLocations, formLocationScope } from "./location";
import { importFormSectionCopy } from "./sectionImport";
import { validateFormDefinition } from "./definition";
import { validateFormField } from "./validation";
import type { FormFieldDefinition, FormLocation } from "./types";

const field = (key: string, sortOrder: number, location: FormLocation): FormFieldDefinition =>
  ({ key, sortOrder, type: "text", label: key, validation: { location } });
const country = field("country", 0, { kind: "country" });
const state = field("state", 1, { kind: "state", parentKey: "country" });
const city = field("city", 2, { kind: "city", parentKey: "state" });
const fields = [country, state, city];
const answers = { country: "India", state: "Karnataka", city: "Bengaluru", address: "21 Main Road" };

describe("location questions", () => {
  it("resolves the selected scope and drops all descendants when an ancestor changes", () => {
    expect(formLocationScope(city, fields, answers)).toEqual({ country: "India", state: "Karnataka" });
    expect(clearDependentLocations(fields, { ...answers, country: "Canada" }, "country"))
      .toEqual({ country: "Canada", address: "21 Main Road" });
    expect(formLocationScope(city, fields, { state: "Karnataka" })).toBeNull();
  });

  it("rejects linking a city directly to a country and validates Indian PINs only when configured", () => {
    const broken = field("city", 2, { kind: "city", parentKey: "country" });
    expect(validateFormDefinition({ name: "Location", fields: [country, state, broken] }).some(issue => issue.code === "invalid_location")).toBe(true);
    const pin = field("pin", 0, { kind: "india_pin" });
    expect(validateFormField(pin, "560001", {})).toBeUndefined();
    expect(validateFormField(pin, "000001", {})?.code).toBe("invalid_pin");
    expect(validateFormField({ ...pin, validation: undefined }, "SW1A 1AA", {})).toBeUndefined();
  });
});

it("remaps a copied location section to its own questions", () => {
  const locationFields = fields.map(question => ({ ...question, sectionKey: "place" }));
  const source = { name: "Visit", sections: [{ key: "place", title: "Place" }], fields: locationFields };
  const copied = importFormSectionCopy(source, source, "place");
  expect(copied?.definition.fields.find(question => question.key === "city_2")?.validation?.location?.parentKey).toBe("state_2");
  expect(copied?.definition.fields.find(question => question.key === "state_2")?.validation?.location?.parentKey).toBe("country_2");
});
