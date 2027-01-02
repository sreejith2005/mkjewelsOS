import { getSupabase as db } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/core";

/**
 * Each franchise's own setup (migration 0694): which sections differ by franchise, and the forms and workflows of one
 * franchise. Super Admin decides; the database checks every call.
 */
export type FranchiseSection = "crm.v1.walkin_form" | "crm.v2.walkin_form" | "attendance.rules" | "attendance.salary";
export type FranchiseSetup = Readonly<{
  /** May switch a section, copy and duplicate. */ can_switch: boolean;
  /** Sections that differ by franchise. */ separate: readonly string[];
  /** The franchises this person may set up. */ franchises: readonly Readonly<{ id: string; name: string }>[];
}>;
const NOTHING: FranchiseSetup = { can_switch: false, separate: [], franchises: [] };

/** Before migration 0694 every section is the same for every franchise. */
export async function loadFranchiseSetup(): Promise<FranchiseSetup> {
  const { data, error } = await db().rpc("franchise_setup");
  if (error) { if (error.code === "PGRST202") return NOTHING; throw error; }
  return (data as unknown as FranchiseSetup | null) ?? NOTHING;
}
export async function saveFranchiseSection(section: FranchiseSection, separate: boolean): Promise<void> {
  const { error } = await db().rpc("franchise_section_save", { p_section: section, p_separate: separate });
  if (error) throw error;
}
export async function copyFranchiseSection(section: FranchiseSection, from: string, to: string): Promise<void> {
  const { error } = await db().rpc("franchise_section_copy", { p_section: section, p_from: from, p_to: to });
  if (error) throw error;
}

export type DefinitionKind = "form" | "fms";
export type FranchiseDefinition = Readonly<{ kind: DefinitionKind; /** Family. */ id: string; name: string; published: boolean; franchise_id: string | null; link_id: string | null }>;
export async function loadFranchiseDefinitions(): Promise<readonly FranchiseDefinition[]> {
  const { data, error } = await db().rpc("franchise_definitions");
  if (error) throw error;
  return data as unknown as readonly FranchiseDefinition[];
}
/** `{ franchise id: family id }`, or `{ everyone: family id }` for the same one everywhere. */
export async function saveFranchiseDefinition(kind: DefinitionKind, families: Readonly<Record<string, string>>): Promise<void> {
  const { error } = await db().rpc("franchise_definition_save", { p_kind: kind, p_families: families as Json });
  if (error) throw error;
}
/** A copy for `franchise`; the original becomes `keep`'s, or stays as it is without one. */
export async function copyFranchiseDefinition(kind: DefinitionKind, family: string, keep: string | null, franchise: string): Promise<Readonly<{ id: string; name: string }>> {
  const { data, error } = await db().rpc("franchise_definition_copy", { p_kind: kind, p_family: family, p_keep: keep, p_franchise: franchise });
  if (error) throw error;
  return data as unknown as Readonly<{ id: string; name: string }>;
}
