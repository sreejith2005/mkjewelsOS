import { describe, expect, it } from "vitest";
import { DEFAULT_SECTION_CONTROLS, isFeatureEnabled, validateFeatureAvailability, validateSectionControls } from "./sectionAvailability";

const controls = (features: Record<string, boolean>, sections: Record<string, boolean> = {}) => ({
  ...DEFAULT_SECTION_CONTROLS,
  section_availability: { ...DEFAULT_SECTION_CONTROLS.section_availability, ...sections },
  feature_availability: { ...DEFAULT_SECTION_CONTROLS.feature_availability, ...features },
});

describe("Developer Mode parts on the client", () => {
  it("opens every part when a server from before 0607 sends none", () => {
    const { feature_availability: _drop, ...old } = DEFAULT_SECTION_CONTROLS;
    const result = validateSectionControls(old);
    expect(isFeatureEnabled(result, "crm.v1.gifts")).toBe(true);
    expect(Object.values(result.feature_availability).every(Boolean)).toBe(true);
  });

  it("refuses a switch that is not true or false and drops parts it does not know", () => {
    expect(() => validateFeatureAvailability({ "crm.v1": "no" })).toThrow();
    expect(() => validateFeatureAvailability([])).toThrow();
    expect(validateFeatureAvailability({ "crm.v9": false })["crm.v9"]).toBeUndefined();
  });

  it("closes a part when it, a part above it or its section is off, and keeps its own choice", () => {
    expect(isFeatureEnabled(controls({ "crm.v1": false }), "crm.v1.gifts")).toBe(false);
    expect(isFeatureEnabled(controls({ "crm.v1": false }), "crm.v2.gifts")).toBe(true);
    expect(isFeatureEnabled(controls({}, { crm: false }), "crm.v2.gifts")).toBe(false);
    const back = controls({ "crm.v1": true, "crm.v1.gifts": false });
    expect(isFeatureEnabled(back, "crm.v1.gifts")).toBe(false);
    expect(isFeatureEnabled(back, "crm.v1.referrals")).toBe(true);
  });

  it("does not depend on the Developer Mode strip", () => {
    const hidden = { ...controls({ "attendance.salary": false }), developer_mode_enabled: false };
    expect(isFeatureEnabled(hidden, "attendance.salary")).toBe(false);
    expect(isFeatureEnabled({ ...hidden, developer_mode_enabled: true }, "attendance.salary")).toBe(false);
  });

  it("treats a name that is not a part as open", () => {
    expect(isFeatureEnabled(controls({}), "settings.permissions")).toBe(true);
  });
});
