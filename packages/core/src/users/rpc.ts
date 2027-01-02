import type { Json } from "../database.types";

/** Official numbers in Users (migration 0622). */
export type UsersFunctions = {
  // Each franchise's own setup (0694).
  franchise_definition_copy: { Args: { p_family: string; p_franchise: string; p_keep: string | null; p_kind: string }; Returns: Json };
  franchise_definition_save: { Args: { p_families: Json; p_kind: string }; Returns: undefined };
  franchise_definitions: { Args: Record<PropertyKey, never>; Returns: Json };
  franchise_section_copy: { Args: { p_from: string | null; p_section: string; p_to: string }; Returns: undefined };
  franchise_section_save: { Args: { p_section: string; p_separate: boolean }; Returns: undefined };
  franchise_setup: { Args: Record<PropertyKey, never>; Returns: Json };
  official_number_remove: { Args: { p_id: string }; Returns: undefined };
  official_number_save: { Args: { p: Json }; Returns: string };
  official_numbers_list: { Args: Record<PropertyKey, never>; Returns: Json };
};
