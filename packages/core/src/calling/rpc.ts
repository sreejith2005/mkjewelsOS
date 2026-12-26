import type { Json } from "../database.types";

/**
 * The calling functions the app calls (migration 0588), kept apart from the generated types like the customer ones.
 * Each has a CRM V1 twin (crm_v1_call_<name>, same arguments and result) that crmRpc chooses.
 */
export type CallingFunctions = {
  crm_v2_call_start: { Args: { p_client_code: string; p_phone?: string | null; p_list_item_id?: string | null; p_channel?: string }; Returns: Json };
  crm_v2_call_report: { Args: { p_entries: Json }; Returns: Json };
  crm_v2_call_recording_done: { Args: { p_call_id: string; p_ok: boolean }; Returns: Json };
  crm_v2_call_save: { Args: { p_call_id: string; p_sheet: Json }; Returns: Json };
  crm_v2_call_get: { Args: { p_call_id: string }; Returns: Json };
  crm_v2_call_of_interaction: { Args: { p_interaction_id: string }; Returns: Json };
  crm_v2_call_lookup: { Args: { p_phone: string }; Returns: Json };
  crm_v2_call_queue: { Args: { p_list_id?: string | null }; Returns: Json };
  crm_v2_call_skip: { Args: { p_item_id: string; p_reason?: string | null }; Returns: Json };
  crm_v2_call_lists: { Args: { p_filters?: Json }; Returns: Json };
  crm_v2_call_list_save: { Args: { p_list: Json }; Returns: Json };
  crm_v2_call_list_add: { Args: { p_list_id: string; p_entries: string[]; p_assignees?: string[] | null }; Returns: Json };
  crm_v2_call_list_items: { Args: { p_list_id: string; p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_v2_call_list_assign: { Args: { p_list_id: string; p_item_ids: string[]; p_assignee?: string | null; p_remove?: boolean }; Returns: Json };
  crm_v2_call_dashboard: { Args: { p_filters?: Json }; Returns: Json };
  crm_v2_call_log: { Args: { p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_v2_call_options: { Args: Record<PropertyKey, never>; Returns: Json };
  // Migration 0590.
  crm_v2_call_upload: { Args: { p_list: Json; p_rows: Json; p_spread?: string[] | null }; Returns: Json };
  crm_v2_call_message: { Args: { p_client_code: string; p_text: string; p_call_id?: string | null }; Returns: Json };
  crm_v2_call_performance: { Args: { p_filters?: Json }; Returns: Json };
  crm_v2_call_insights_setup: { Args: { p_enabled?: boolean | null }; Returns: Json };
  crm_v2_call_insights: { Args: { p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  // Migration 0591: the Calls section.
  crm_v2_call_home: { Args: { p_filters?: Json }; Returns: Json };
  crm_v2_call_allocations: { Args: { p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_v2_call_follow_ups: { Args: { p_when?: string; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_v2_call_dial: { Args: { p_phone: string; p_name?: string | null; p_mode?: string; p_channel?: string }; Returns: Json };
  crm_v2_call_team: { Args: { p_filters?: Json }; Returns: Json };
  crm_v2_call_report_whatsapp: { Args: { p_entries: Json }; Returns: Json };
  // Migration 0592.
  crm_v2_call_make_client: { Args: { p_call_id: string; p_name: string }; Returns: Json };
  // Migration 0595.
  crm_v2_call_link_form: { Args: { p_form_template_id: string | null }; Returns: Json };
  // Migration 0596.
  crm_v2_call_delete: { Args: { p_call_ids: string[] }; Returns: Json };
  // Migration 0633.
  crm_v2_call_add: { Args: { p_calls: Json }; Returns: Json };
  crm_v2_call_whatsapp_open: { Args: { p_client_code: string }; Returns: Json };
};
