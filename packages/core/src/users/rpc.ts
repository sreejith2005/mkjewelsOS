import type { Json } from "../database.types";

/** Official numbers in Users (migration 0622). */
export type UsersFunctions = {
  official_number_remove: { Args: { p_id: string }; Returns: undefined };
  official_number_save: { Args: { p: Json }; Returns: string };
  official_numbers_list: { Args: Record<PropertyKey, never>; Returns: Json };
};
