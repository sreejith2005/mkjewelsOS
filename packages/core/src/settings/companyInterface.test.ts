import { describe, expect, it } from "vitest";
import {
  DEFAULT_COMPANY_INTERFACE_SETTING,
  companyInterfaceConfirmation,
  newerCompanyInterfaceSetting,
  parseCompanyInterfaceSetting,
  resolveCompanyInterface,
} from "./index";

const admin = { userId: "u1", tenantId: "t1", isSuperAdmin: true };
const staff = { userId: "u2", tenantId: "t1", isSuperAdmin: false };

describe("company interface setting", () => {
  it("accepts only the exact server shape", () => {
    expect(parseCompanyInterfaceSetting({ interface: "focus", revision: 3 })).toEqual({ interface: "focus", revision: 3 });
    expect(parseCompanyInterfaceSetting({ interface: "Focus", revision: 3 })).toBeNull();
    expect(parseCompanyInterfaceSetting({ interface: "focus", revision: -1 })).toBeNull();
    expect(parseCompanyInterfaceSetting({ interface: "focus", revision: 1.5 })).toBeNull();
    expect(parseCompanyInterfaceSetting({ interface: "<script>", revision: 1 })).toBeNull();
    expect(parseCompanyInterfaceSetting(null)).toBeNull();
    expect(parseCompanyInterfaceSetting([])).toBeNull();
  });

  it("never lets a late, older answer replace a newer one", () => {
    const newer = { interface: "focus" as const, revision: 4 };
    expect(newerCompanyInterfaceSetting(newer, { interface: "classic", revision: 3 })).toBe(newer);
    expect(newerCompanyInterfaceSetting(newer, { interface: "classic", revision: 5 })).toEqual({ interface: "classic", revision: 5 });
    expect(newerCompanyInterfaceSetting(null, newer)).toBe(newer);
  });
});

describe("resolveCompanyInterface", () => {
  it("is Classic before sign-in, whatever is stored", () => {
    expect(resolveCompanyInterface({ setting: { interface: "focus", revision: 2 }, identity: null, preview: { interface: "focus", userId: "u1", tenantId: "t1" }, focusFailedRevision: null }).resolved).toBe("classic");
  });

  it("defaults missing configuration to Classic", () => {
    expect(resolveCompanyInterface({ setting: null, identity: staff, preview: null, focusFailedRevision: null }).resolved).toBe("classic");
    expect(resolveCompanyInterface({ setting: DEFAULT_COMPANY_INTERFACE_SETTING, identity: staff, preview: null, focusFailedRevision: null }).resolved).toBe("classic");
  });

  it("follows the company choice for everyone", () => {
    expect(resolveCompanyInterface({ setting: { interface: "focus", revision: 1 }, identity: staff, preview: null, focusFailedRevision: null }).resolved).toBe("focus");
  });

  it("honours a preview only for the Super Admin who started it, in the same tenant", () => {
    const preview = { interface: "focus" as const, userId: "u1", tenantId: "t1" };
    expect(resolveCompanyInterface({ setting: DEFAULT_COMPANY_INTERFACE_SETTING, identity: admin, preview, focusFailedRevision: null })).toEqual({ resolved: "focus", previewing: true, recovered: false });
    expect(resolveCompanyInterface({ setting: DEFAULT_COMPANY_INTERFACE_SETTING, identity: staff, preview, focusFailedRevision: null }).resolved).toBe("classic");
    expect(resolveCompanyInterface({ setting: DEFAULT_COMPANY_INTERFACE_SETTING, identity: { ...admin, tenantId: "t2" }, preview, focusFailedRevision: null }).resolved).toBe("classic");
    expect(resolveCompanyInterface({ setting: DEFAULT_COMPANY_INTERFACE_SETTING, identity: { ...admin, isSuperAdmin: false }, preview, focusFailedRevision: null }).resolved).toBe("classic");
  });

  it("falls back to Classic on this device when Focus failed for the current revision only", () => {
    const setting = { interface: "focus" as const, revision: 7 };
    expect(resolveCompanyInterface({ setting, identity: staff, preview: null, focusFailedRevision: 7 })).toEqual({ resolved: "classic", previewing: false, recovered: true });
    expect(resolveCompanyInterface({ setting: { ...setting, revision: 8 }, identity: staff, preview: null, focusFailedRevision: 7 }).resolved).toBe("focus");
  });
});

describe("companyInterfaceConfirmation", () => {
  it("names the company and the impact", () => {
    expect(companyInterfaceConfirmation("MK Jewels", "focus")).toBe("Switch everyone at MK Jewels to Focus? People filling a form will finish first.");
    expect(companyInterfaceConfirmation(" ", "classic")).toContain("your company");
  });
});
