import { describe, expect, it } from "vitest";
import { audienceSummary, departmentSees, peopleSeeing, personSees, sameAudience, setDepartment, setEveryone, setPerson, type FormAudienceDepartment } from "./audience";

const crm: FormAudienceDepartment = { id: "crm", name: "CRM", people: [{ id: "asha", name: "Asha" }, { id: "bina", name: "Bina" }] };
const sales: FormAudienceDepartment = { id: "sales", name: "Sales", people: [{ id: "chirag", name: "Chirag" }] };
const all = [crm, sales];

describe("who can see a form", () => {
  it("one department, then only one person of it", () => {
    let audience = setDepartment(setEveryone(false), crm, true);
    expect([personSees(audience, "asha", "crm"), personSees(audience, "chirag", "sales")]).toEqual([true, false]);
    expect(audienceSummary(audience, all)).toBe("Only CRM");
    audience = setPerson(audience, "bina", "crm", false);
    expect(peopleSeeing(audience, crm)).toBe(1);
    expect(audienceSummary(audience, all)).toBe("Only CRM, without 1 person");
    audience = setPerson(audience, "chirag", "sales", true);
    expect(audienceSummary(audience, all)).toBe("Only CRM and 1 person, without 1 person");
  });
  it("everyone but a department, and one person of it after all", () => {
    let audience = setDepartment(setEveryone(true), sales, false);
    expect(departmentSees(audience, "sales")).toBe(false);
    expect(audienceSummary(audience, all)).toBe("Everyone, except Sales");
    audience = setPerson(audience, "chirag", "sales", true);
    expect(audienceSummary(audience, all)).toBe("Everyone, except Sales, and 1 person");
  });
  it("keeps only what differs, so nothing is stored for a choice taken back", () => {
    const start = setEveryone(true);
    expect(sameAudience(setDepartment(setDepartment(start, sales, false), sales, true), start)).toBe(true);
    expect(sameAudience(setPerson(setPerson(start, "asha", "crm", false), "asha", "crm", true), start)).toBe(true);
    expect(sameAudience(setPerson(start, "asha", "crm", false), start)).toBe(false);
  });
  it("ticking a department takes all its people along", () => {
    const audience = setDepartment(setPerson(setEveryone(false), "bina", "crm", true), crm, false);
    expect(audience).toEqual({ everyone: false, departments: {}, people: {} });
    expect(audienceSummary(audience, all)).toBe("Nobody yet");
    expect(audienceSummary(setEveryone(true), all)).toBe("Everyone");
  });
});
