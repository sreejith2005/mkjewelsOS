import type { Json } from "../database.types";

/** The Marketing functions the app calls (migration 0578), kept apart from the generated types like the customer ones. */
export type MarketingFunctions = {
  marketing_evidence_path: { Args: { p_id: string }; Returns: string };
  marketing_evidence_remove: { Args: { p_id: string }; Returns: undefined };
  marketing_simple_agencies: { Args: Record<PropertyKey, never>; Returns: Json };
  marketing_simple_campaign: { Args: { p_id: string }; Returns: Json };
  marketing_simple_campaigns: { Args: { p_show?: string }; Returns: Json };
  marketing_simple_export: { Args: { p_what: string; p_id?: string | null }; Returns: boolean };
  marketing_simple_home: { Args: Record<PropertyKey, never>; Returns: Json };
  marketing_simple_progress: { Args: { p_id: string; p_version: number; p_action: string; p_data?: Json }; Returns: number };
  marketing_simple_proof: { Args: { p_item: string; p_data: Json }; Returns: string };
  marketing_simple_remove: { Args: { p_what: string; p_id: string }; Returns: undefined };
  marketing_simple_results: { Args: { p_from: string | null; p_to: string | null }; Returns: Json };
  marketing_simple_save: { Args: { p_what: string; p_id: string | null; p_version: number | null; p_data: Json }; Returns: string };
  marketing_simple_setup: { Args: Record<PropertyKey, never>; Returns: undefined };
  marketing_simple_spend: { Args: { p_campaign?: string | null }; Returns: Json };
  marketing_simple_start: { Args: Record<PropertyKey, never>; Returns: Json };
  marketing_simple_tick: { Args: { p_id: string; p_done: boolean }; Returns: undefined };
  marketing_simple_work: { Args: { p_from?: string | null; p_to?: string | null; p_mine?: boolean; p_done?: boolean }; Returns: Json };
};
