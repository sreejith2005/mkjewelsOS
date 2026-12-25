import { describe, expect, it } from "vitest";
import {
  audienceChangeCount, audienceChanges, audienceDifference, audienceMode, explainAudience, rulesOf, withCustomRole, withEffect, withMode, withRole,
  type AudiencePerson, type PermissionAudience,
} from "./audience";

const person = (id: string, over: Partial<AudiencePerson> = {}): AudiencePerson => ({
  id, name: id, code: null, role: "staff", authority: null, branchId: null, departmentId: null, designationId: null, effect: null, scopeAuthorities: [], allowed: false, ...over,
});
const audience: PermissionAudience = {
  key: "attendance.view_team", revision: "r1", sectionEnabled: true, scopeEnforced: false,
  roles: (["admin", "manager", "hr", "crm", "staff", "doer", "housekeeping"] as const).map((role) => ({ role, configured: null })),
  departments: [
    { id: "sales", name: "Sales", effect: null, members: 2, isCrm: false },
    { id: "ops", name: "Operations", effect: null, members: 1, isCrm: false },
    { id: "crm", name: "CRM", effect: null, members: 1, isCrm: true },
  ],
  designations: [],
  people: [
    person("sam", { departmentId: "sales" }), person("riya", { departmentId: "sales", effect: "grant", allowed: true }),
    person("omi", { departmentId: "ops" }), person("chitra", { role: "crm", departmentId: "crm" }), person("hema", { role: "hr", allowed: true }),
  ],
};
const allowed = (rules: ReturnType<typeof rulesOf>) => audience.people.filter((p) => explainAudience(audience.key, p, rules, false).effective).map((p) => p.id);

describe("who has access, and everyone except", () => {
  it("reads the saved rules the same way as the database", () => {
    const rules = rulesOf(audience);
    expect(audienceMode(audience.key, rules)).toBe("by_role");
    for (const p of audience.people) expect(explainAudience(audience.key, p, rules, false).effective, p.id).toBe(p.allowed);
  });

  it("everyone except Sales: every role and the CRM department allowed, Sales not, her own setting still wins", () => {
    const rules = withEffect(withMode(audience.key, rulesOf(audience), "everyone", ["crm"]), "departments", "sales", "deny");
    expect(audienceMode(audience.key, rules)).toBe("everyone");
    expect(allowed(rules)).toEqual(["riya", "omi", "chitra", "hema"]);
    expect(explainAudience(audience.key, audience.people[0]!, rules, false).decidedBy).toBe("department");
    expect(explainAudience(audience.key, audience.people[1]!, rules, false).decidedBy).toBe("user");
  });

  it("only Operations: no role, Operations allowed", () => {
    const rules = withEffect(withMode(audience.key, rulesOf(audience), "only", ["crm"]), "departments", "ops", "grant");
    expect(audienceMode(audience.key, rules)).toBe("only");
    expect(allowed(rules)).toEqual(["riya", "omi"]);
  });

  it("sends only what changed and shows who gains and loses before saving", () => {
    const next = withEffect(withMode(audience.key, rulesOf(audience), "everyone", ["crm"]), "departments", "sales", "deny");
    const changes = audienceChanges(rulesOf(audience), next);
    expect(changes.roles).toEqual({ staff: true, doer: true, housekeeping: true });
    expect(changes.departments).toEqual({ sales: "deny", crm: "grant" });
    expect(audienceChangeCount(changes)).toBe(5);
    const { gain, lose } = audienceDifference(audience, next);
    expect(gain.map((p) => p.id)).toEqual(["omi", "chitra"]);
    expect(lose).toEqual([]);
  });

  it("sets a role back to its default when it matches", () => {
    const off = withRole(rulesOf(audience), audience.key, "hr", false);
    expect(off.roles.hr).toBe(false);
    expect(withRole(off, audience.key, "hr", true).roles.hr).toBeNull();
    expect(audienceChangeCount(audienceChanges(rulesOf(audience), withRole(off, audience.key, "hr", true)))).toBe(0);
  });

  it("gives person-only permissions to named people only", () => {
    expect(audienceMode("tasks.quick_delegation", rulesOf({ ...audience, key: "tasks.quick_delegation" }))).toBe("only");
  });
});

it("counts and changes custom roles with the system ones", () => {
  const withRole: PermissionAudience = { ...audience, customRoles: [{ id: "mis", name: "MIS", baseRole: "staff", configured: false }], people: [person("mira", { customRoleId: "mis" }), person("sam")] };
  const everyone = withMode(withRole.key, rulesOf(withRole), "everyone", []);
  expect(audienceMode(withRole.key, everyone, withRole.customRoles)).toBe("everyone");
  expect(audienceDifference(withRole, everyone).gain.map((item) => item.id)).toEqual(["mira", "sam"]);
  const exceptMis = withCustomRole(everyone, "mis", false);
  expect(audienceMode(withRole.key, exceptMis, withRole.customRoles)).toBe("by_role");
  expect(audienceDifference(withRole, exceptMis).gain.map((item) => item.id)).toEqual(["sam"]);
  expect(audienceChanges(rulesOf(withRole), exceptMis).customRoles).toEqual({});
});
