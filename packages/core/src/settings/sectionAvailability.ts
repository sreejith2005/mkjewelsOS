import { PAGE_IDS, type PageId, type UserRole } from "../roleMenu.ts";
import { SECTION_PARENT } from "../permissions/catalog.ts";
import { DEFAULT_FEATURE_AVAILABILITY, FEATURE_REGISTRY, featureAncestors, isFeatureId } from "./featureRegistry.ts";

export type SectionAvailability = Readonly<Record<PageId, boolean>>;

/** On/off for each part below a section (featureRegistry.ts); a part missing here is on. */
export type FeatureAvailability = Readonly<Record<string, boolean>>;

export type SectionControls = Readonly<{
  developer_mode_enabled: boolean;
  section_availability: SectionAvailability;
  feature_availability: FeatureAvailability;
  settings_version: number;
}>;

export const DEFAULT_SECTION_AVAILABILITY: SectionAvailability = Object.freeze(
  Object.fromEntries(PAGE_IDS.map((page) => [page, true])) as Record<PageId, boolean>,
);

export const DEFAULT_SECTION_CONTROLS: SectionControls = Object.freeze({
  developer_mode_enabled: false,
  section_availability: DEFAULT_SECTION_AVAILABILITY,
  feature_availability: DEFAULT_FEATURE_AVAILABILITY,
  settings_version: 0,
});

export function validateSectionControls(input: unknown): SectionControls {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Section controls must be an object");
  const value = input as Record<string, unknown>;
  if (typeof value.developer_mode_enabled !== "boolean" || !Number.isInteger(value.settings_version) || (value.settings_version as number) < 0) throw new Error("Invalid section controls");
  if (!value.section_availability || typeof value.section_availability !== "object" || Array.isArray(value.section_availability)) throw new Error("Section availability must be an object");
  const availability = { ...value.section_availability } as Record<string, unknown>;
  // An older server may not know an additive section yet. Preserve all
  // existing maintenance flags, and keep only the missing new section closed.
  for (const added of ["sales_recording", "marketing", "attendance", "calls", "training"]) if (!(added in availability)) availability[added] = false;
  if (Object.keys(availability).some((key) => !PAGE_IDS.includes(key as PageId)) || PAGE_IDS.some((key) => typeof availability[key] !== "boolean")) throw new Error("Invalid section availability");
  return {
    developer_mode_enabled: value.developer_mode_enabled,
    section_availability: Object.fromEntries(PAGE_IDS.map((key) => [key, availability[key]])) as SectionAvailability,
    feature_availability: validateFeatureAvailability(value.feature_availability),
    settings_version: value.settings_version as number,
  };
}

/**
 * The parts' switches (0608). A server from before 0608 sends none: every part is then on, and its section's own switch
 * (kept above) still decides. A part the app does not know yet is dropped; a value that is not true or false is refused.
 */
export function validateFeatureAvailability(input: unknown): FeatureAvailability {
  if (input === undefined || input === null) return DEFAULT_FEATURE_AVAILABILITY;
  if (typeof input !== "object" || Array.isArray(input)) throw new Error("Feature availability must be an object");
  const value = input as Record<string, unknown>;
  if (Object.values(value).some((flag) => typeof flag !== "boolean")) throw new Error("Invalid feature availability");
  return Object.fromEntries(FEATURE_REGISTRY.map((item) => [item.id, value[item.id] !== false]));
}

/** A part's own switch, leaving out its parents. */
export function isFeatureSwitchedOn(controls: SectionControls, feature: string): boolean {
  return controls.feature_availability[feature] !== false;
}

/**
 * Whether a part is open: its own switch, every part above it and its section are on. Developer Mode's strip being
 * shown or hidden never changes this.
 */
export function isFeatureEnabled(controls: SectionControls, feature: string): boolean {
  if (!isFeatureId(feature)) return true;
  if (!isFeatureSwitchedOn(controls, feature)) return false;
  for (const parent of featureAncestors(feature)) {
    if (isFeatureId(parent)) { if (!isFeatureSwitchedOn(controls, parent)) return false; }
    else if (isSectionUnderMaintenance(controls, parent as PageId)) return false;
  }
  return true;
}

/**
 * A disabled section stays disabled whether or not the Developer Mode control
 * strip is showing. `developer_mode_enabled` only controls the strip; tying
 * enforcement to it re-enabled every section as soon as a Super Admin hid the
 * strip. Legacy sub-pages follow their parent section.
 */
export function isSectionUnderMaintenance(controls: SectionControls, page: PageId): boolean {
  const parent = SECTION_PARENT[page];
  return controls.section_availability[page] === false || (parent !== undefined && controls.section_availability[parent] === false);
}

export function canBypassSectionMaintenance(role: UserRole): boolean {
  return role === "super_admin";
}
