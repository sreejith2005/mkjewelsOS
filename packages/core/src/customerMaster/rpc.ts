import type { Json } from "../database.types";

/**
 * Public signatures of the customer master RPCs (migrations 0405-0409). Kept
 * separate from the generated bulk types, like the customer integration
 * signatures. The customer_ingest_* functions are service-role only.
 */
export type CustomerMasterFunctions = {
  customer_search: {
    Args: { p_query: string; p_limit?: number };
    Returns: {
      client_id: string; client_code: string; household_code: string; referral_code: string;
      primary_name: string | null; primary_phone: string | null; segment: string; lifecycle_stage: string;
      city: string | null; matched_on: string;
    }[];
  };
  customer_get_profile: { Args: { p_client_id: string }; Returns: Json };
  customer_get_timeline: { Args: { p_client_id: string; p_limit?: number; p_before?: string | null }; Returns: Json };
  customer_get_timeline_v2: { Args: { p_client_id: string; p_kind?: string; p_offset?: number; p_limit?: number; p_sort?: string }; Returns: Json };
  customer_calls_by_staff: {
    Args: { p_day?: string | null };
    Returns: { staff_user_id: string | null; staff_name: string | null; calls: number; reached: number; positive: number; negative: number; not_connected: number }[];
  };
  customer_get_client_page: { Args: { p_client_code: string }; Returns: Json };
  // Migration 0527: verified customer data.
  customer_verify: { Args: { p_client_id: string; p_phone: string | null; p_outcome: string; p_fields?: string[]; p_note?: string | null; p_form_template_id?: string | null }; Returns: Json };
  // Migration 0529: the box in forms, and the tag on other CRM screens.
  customer_verify_lookup: { Args: { p_phone: string }; Returns: Json };
  customer_verify_statuses: { Args: { p_codes: string[] }; Returns: Json };
  // Migration 0537: review duplicates by rule.
  customer_rule_review_overview: { Args: Record<string, never>; Returns: Json };
  customer_rule_review_items: { Args: { p_rule: string; p_view?: string; p_offset?: number; p_limit?: number }; Returns: Json };
  customer_rule_review_decide: { Args: { p_ids: string[]; p_action: string; p_batch?: string | null; p_family?: Json | null }; Returns: Json };
  customer_rule_review_decide_rule: { Args: { p_rule: string; p_action: string; p_batch?: string | null }; Returns: Json };
  customer_rule_review_undo: { Args: { p_batch: string }; Returns: Json };
  // Migration 0538: AI on request and the merge step.
  customer_rule_merge_items: { Args: { p_view?: string; p_offset?: number; p_limit?: number }; Returns: Json };
  customer_rule_merge: { Args: { p_ids: string[] }; Returns: Json };
  customer_rule_unmerge: { Args: { p_ids: string[] }; Returns: Json };
  customer_verify_withdraw: { Args: { p_verification_id: string; p_reason?: string | null }; Returns: Json };
  customer_trusted_sources: { Args: Record<string, never>; Returns: Json };
  customer_trusted_source_preview: { Args: { p_source: string }; Returns: Json };
  customer_trusted_source_set: { Args: { p_source: string; p_fields: string[]; p_scope: string; p_note?: string | null }; Returns: Json };
  customer_trusted_source_remove: { Args: { p_source: string; p_note?: string | null }; Returns: Json };
  customer_verification_overview: { Args: { p_filters?: Json }; Returns: Json };
  customer_get_interaction_page: { Args: { p_interaction_code: string }; Returns: Json };
  customer_list: { Args: { p_filters?: Json; p_limit?: number; p_offset?: number }; Returns: Json };
  customer_list_filters: { Args: { p_franchise?: string | null; p_everyone?: boolean }; Returns: Json };
  // Migration 0653: saved filters.
  customer_saved_filters: { Args: Record<string, never>; Returns: Json };
  customer_saved_filter_counts: { Args: { p_ids: string[]; p_franchise?: string | null }; Returns: Json };
  customer_saved_filter_preview: { Args: { p_request: Json; p_id?: string | null }; Returns: Json };
  customer_saved_filter_save: { Args: { p_filter: Json }; Returns: Json };
  customer_saved_filter_revert: { Args: { p_id: string; p_version: number; p_to?: number | null }; Returns: Json };
  customer_saved_filter_page: { Args: { p_id: string }; Returns: Json };
  customer_saved_filter_accept: { Args: { p_id: string }; Returns: Json };
  customer_saved_filter_choose: { Args: { p_id: string; p_codes: string[]; p_added: boolean | null }; Returns: Json };
  customer_kept_out_matches: { Args: { p_request: Json }; Returns: Json };
  customer_kept_out_tags: { Args: { p_codes: string[] }; Returns: Json };
  customer_review_list: { Args: Record<string, never>; Returns: Json };
  customer_form_lookup: { Args: { p_phone: string }; Returns: Json };
  customer_pincode_lookup: { Args: { p_pincode: string }; Returns: Json };
  customer_review_decide: { Args: { p_review_id: string; p_same: boolean }; Returns: Json };
  customer_set_data_review: { Args: { p_client_code: string; p_main: boolean }; Returns: Json };
  customer_review_queue: { Args: { p_kind: string; p_offset?: number }; Returns: Json };
  customer_table: { Args: { p_request: Json }; Returns: Json };
  // Migration 0541: universal search.
  customer_search_suggest: { Args: { p_q: string; p_franchise?: string | null }; Returns: Json };
  customer_search_why: { Args: { p_q: string; p_codes: string[]; p_scopes?: Json | null; p_possible?: boolean }; Returns: Json };
  customer_search_index_status: { Args: Record<string, never>; Returns: Json };
  // Migration 0545: editing a customer.
  customer_edit_form: { Args: { p_client_code: string }; Returns: Json };
  customer_edit_values: { Args: { p_field: string; p_q?: string | null }; Returns: Json };
  customer_delete_preview: { Args: { p_request: Json }; Returns: Json };
  customer_delete_clients: { Args: { p_request: Json; p_expect: number; p_keep_buyers?: boolean; p_reason?: string | null }; Returns: Json };
  customer_restore_clients: { Args: { p_deletion: string | null; p_codes?: string[] | null }; Returns: Json };
  customer_deletions: { Args: Record<string, never>; Returns: Json };
  customer_save_edits: { Args: { p_client_code: string; p_version: number; p_changes: Json; p_reason?: string | null }; Returns: Json };
  customer_revert_edit: { Args: { p_correction_id: string; p_version: number }; Returns: Json };
  customer_edit_history: { Args: { p_client_code: string }; Returns: Json };
  // Migration 0546: merge from a customer's page.
  customer_merge_candidates: { Args: { p_client_code: string; p_q: string }; Returns: Json };
  customer_merge_compare: { Args: { p_code_a: string; p_code_b: string }; Returns: Json };
  customer_merge: { Args: { p_keep_code: string; p_remove_code: string; p_take?: string[]; p_reason?: string | null }; Returns: Json };
  customer_merges: { Args: { p_client_code: string }; Returns: Json };
  customer_merge_undo: { Args: { p_change: string }; Returns: Json };
  // Migration 0547: family and referrals with evidence.
  customer_relationships: { Args: { p_client_code: string }; Returns: Json };
  customer_family_change: { Args: { p_client_code: string; p_action: string; p_other_code: string; p_reason?: string | null }; Returns: Json };
  customer_referrer_set: { Args: { p_client_code: string; p_referrer_code: string | null; p_reason?: string | null }; Returns: Json };
  customer_relationship_undo: { Args: { p_edit: string }; Returns: Json };
  // Migration 0571: family decided in Review duplicates, on the customer.
  customer_family_links: { Args: { p_client_code: string }; Returns: Json };
  customer_family_link_update: { Args: { p_link: string; p_relation: string; p_sure?: boolean; p_remove?: boolean }; Returns: Json };
  // Migration 0548: each person's page view and the sources of a customer.
  customer_view_prefs: { Args: Record<string, never>; Returns: Json };
  customer_view_prefs_save: { Args: { p_prefs: Json }; Returns: Json };
  customer_sources_summary: { Args: { p_client_code: string }; Returns: Json };
  // Migration 0556: CRM V2 as its own section.
  crm_v2_customer_list: { Args: { p_filters: Json; p_limit?: number; p_offset?: number }; Returns: Json };
  crm_v2_customer_list_filters: { Args: { p_franchise?: string | null }; Returns: Json };
  crm_v2_walkin_lookup: { Args: { p_q: string }; Returns: Json };
  // Migration 0562: one timeline entry with its whole record.
  crm_v2_activity: { Args: { p_client_code: string; p_interaction_code: string }; Returns: Json };
  // Migration 0543: "Search all data".
  customer_search_data_suggest: { Args: { p_text: string }; Returns: Json };
  customer_search_data_words: { Args: { p_text: string }; Returns: Json };
  customer_search_rejected_words: { Args: { p_text: string }; Returns: Json };
  customer_search_reject_word: { Args: { p_typed: string; p_word: string; p_undo?: boolean }; Returns: Json };
  customer_search_data_counts: { Args: { p_terms: Json; p_franchise?: string | null; p_include_data_problems?: boolean; p_request?: Json }; Returns: Json };
  customer_search_data_why: { Args: { p_terms: Json; p_codes: string[]; p_scopes?: Json | null }; Returns: Json };
  // Migration 0652: "Found in".
  customer_search_places: { Args: { p_request: Json }; Returns: Json };
  customer_search_place: { Args: { p_request: Json; p_term: number; p_place: string; p_source?: string | null }; Returns: Json };
  // Migration 0648: both halves of the CRM V1 client profile, one opening.
  // Migration 0649: undo of one save, and what a place lies in.
  customer_undo_save: { Args: { p_client_code: string; p_saved: number; p_version: number }; Returns: Json };
  customer_place_levels: { Args: { p_code: string | null; p_pincode: string | null }; Returns: Json };
  customer_client_profile: { Args: { p_client_code: string }; Returns: Json };
  // Migration 0645: choosing columns.
  customer_field_counts: { Args: { p_request: Json }; Returns: Json };
  // Migration 0682: the Source filter's choices.
  customer_source_choices: { Args: { p_franchise?: string | null; p_everyone?: boolean }; Returns: Json };
  customer_column_sets_save: { Args: { p_sets: Json }; Returns: Json };
  customer_export_start: { Args: { p_request: Json }; Returns: Json };
  customer_export_prepare: { Args: { p_id: string }; Returns: Json };
  customer_export_rows: { Args: { p_id: string; p_after: number; p_limit: number }; Returns: Json };
  customer_export_finish: { Args: { p_id: string; p_rows: number }; Returns: Json };
  customer_export_history: { Args: { p_limit?: number }; Returns: Json };
  customer_std_overview: { Args: Record<string, never>; Returns: Json };
  customer_std_queue: { Args: { p_field: string; p_show?: string; p_offset?: number; p_q?: string | null }; Returns: Json };
  customer_std_preview: { Args: { p_field: string; p_input_key: string }; Returns: Json };
  customer_std_decide: { Args: { p_field: string; p_input_key: string; p_decision: Json; p_reason?: string | null }; Returns: Json };
  customer_std_review_draft: { Args: { p_rule_id: string; p_approve: boolean; p_reason?: string | null }; Returns: Json };
  customer_std_end_rule: { Args: { p_rule_id: string; p_reason: string }; Returns: Json };
  customer_std_rules: { Args: { p_field: string; p_offset?: number }; Returns: Json };
  customer_std_set_policy: { Args: { p_field: string; p_policy: string; p_multi?: boolean }; Returns: Json };
  customer_std_reprocess: { Args: { p_field: string }; Returns: Json };
  customer_std_ai_suggestions: { Args: { p_field?: string | null; p_band?: string; p_offset?: number; p_q?: string | null; p_limit?: number }; Returns: Json };
  customer_std_ai_suggestion_ids: { Args: { p_field?: string | null; p_band?: string; p_q?: string | null }; Returns: Json };
  customer_std_ai_review: { Args: { p_rule_ids: string[]; p_approve: boolean; p_reason?: string | null }; Returns: Json };
  customer_std_ai_auto: { Args: { p_on: boolean }; Returns: Json };
  customer_std_ai_progress: { Args: { p_field?: string | null }; Returns: Json };
  customer_std_rules_overview: { Args: Record<string, never>; Returns: Json };
  customer_std_rules_auto: { Args: { p_on: boolean }; Returns: Json };
  customer_std_board: { Args: { p_status?: string; p_field?: string | null; p_q?: string | null; p_offset?: number }; Returns: Json };
  customer_std_rules_apply_one: { Args: { p_field: string; p_input_key: string }; Returns: Json };
  customer_std_board_keys: { Args: { p_status?: string; p_field?: string | null; p_q?: string | null }; Returns: Json };
  customer_std_rules_apply_many: { Args: { p_items: Json }; Returns: Json };
  customer_name_review: { Args: { p_reason?: string | null; p_offset?: number }; Returns: Json };
  customer_name_decide: { Args: { p_id: string; p_name?: string | null }; Returns: Json };
  customer_std_ai_edit: { Args: { p_rule_id: string; p_decision: Json }; Returns: Json };
  customer_ref_values: { Args: { p_domain: string; p_q?: string | null; p_offset?: number }; Returns: Json };
  customer_ref_save: { Args: { p_request: Json }; Returns: Json };
  customer_table_fields: { Args: Record<string, never>; Returns: Json };
  customer_table_values: { Args: { p_field: string; p_q?: string | null; p_franchise?: string | null }; Returns: Json };
  customer_ingest_state: { Args: { p_source: string }; Returns: Json };
  customer_ingest_sheet_rows: { Args: { p_source: string; p_rows: Json; p_next_row?: number | null }; Returns: Json };
  customer_ingest_store: { Args: { p_source: string; p_rows: Json; p_options?: Json }; Returns: Json };
  customer_ingest_finish_scan: { Args: { p_source: string; p_limit?: number }; Returns: Json };
  customer_ingest_apply: { Args: { p_source: string; p_limit?: number }; Returns: Json };
  customer_ingest_note_error: { Args: { p_source: string; p_error: string }; Returns: undefined };
  // The CRM workspace (migration 0513).
  crm_workspace: { Args: Record<string, never>; Returns: Json };
  crm_dashboard: { Args: { p_filters?: Json }; Returns: Json };
  crm_dashboard_drill: { Args: { p_filters: Json; p_key: string; p_offset?: number; p_limit?: number }; Returns: Json };
  // CRM V2 marketing analytics and CRM performance (migration 0565).
  crm_v2_analytics: { Args: { p_filters?: Json }; Returns: Json };
  crm_v2_analytics_drill: { Args: { p_filters: Json; p_key: string; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_v2_analytics_options: { Args: { p_franchise?: string | null }; Returns: Json };
  crm_not_bought: { Args: { p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_purchase_shifted: { Args: { p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_availability: { Args: { p_branch_id: string }; Returns: Json };
  crm_availability_save: { Args: { p_branch_id: string; p_user_ids: string[] }; Returns: Json };
  crm_branch_pool_save: { Args: { p_branch_id: string; p_user_ids: string[] }; Returns: Json };
  crm_walkin_register: { Args: { p_request: Json }; Returns: Json };
  crm_walkin_queue: { Args: { p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  // The Walk-in page's list (migration 0577).
  crm_visit_extras: { Args: { p_codes: string[] }; Returns: Json };
  crm_walkin_list: { Args: { p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_walkin_reassign: { Args: { p_queue_id: string; p_user_id: string | null; p_note?: string | null }; Returns: Json };
  crm_walkin_cancel: { Args: { p_queue_id: string; p_reason: string }; Returns: Json };
  crm_walkin_entry: { Args: { p_queue_id: string }; Returns: Json };
  crm_walkin_save_draft: { Args: { p_queue_id: string; p_template_id: string; p_answers: Json; p_expected_version: number }; Returns: Json };
  crm_walkin_submit: { Args: { p_queue_id: string; p_template_id: string; p_answers: Json; p_idempotency_key: string }; Returns: Json };
  crm_form_binding: { Args: Record<string, never>; Returns: Json };
  crm_franchise_form: { Args: { p_franchise: string }; Returns: Json };
  crm_franchise_form_save: { Args: { p_form_family_id: string; p_field_map: Json; p_franchise: string }; Returns: Json };
  crm_form_binding_save: { Args: { p_form_family_id: string; p_field_map: Json }; Returns: Json };
  crm_add_referrals: { Args: { p_request: Json }; Returns: Json };
  crm_referrals: { Args: { p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_gift_lookup: { Args: { p_phone: string }; Returns: Json };
  // CRM V2 (migration 0532): reads over the same customer master.
  crm_v2_find_by_phone: { Args: { p_phone: string }; Returns: Json };
  crm_v2_client_360: { Args: { p_client_code: string }; Returns: Json };
  crm_v2_timeline: { Args: { p_client_code: string; p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  // A client's FMS orders, by their numbers (migration 0636).
  crm_v2_client_orders: { Args: { p_client_code: string; p_offset?: number; p_limit?: number }; Returns: Json };
  // CRM V2 phase 2 (migration 0533).
  crm_v2_client_tab: { Args: { p_client_code: string; p_tab: string; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_v2_create_follow_up: { Args: { p_client_code: string; p_kind: string; p_due_at: string; p_reason?: string | null; p_assigned_to?: string | null }; Returns: Json };
  crm_v2_close_follow_up: { Args: { p_follow_up_code: string; p_status: string; p_note?: string | null }; Returns: Json };
  crm_v2_add_remark: { Args: { p_client_code: string; p_body: string; p_important?: boolean }; Returns: Json };
  crm_v2_withdraw_remark: { Args: { p_remark_id: string; p_reason?: string | null }; Returns: undefined };
  // CRM V2's own store (migration 0535): main-database customers with a number, for the read-only note.
  // CRM V2 customer list (migration 0539): only CRM V2's own customers.
  crm_v2_clients: { Args: { p_search?: string | null; p_limit?: number; p_offset?: number }; Returns: Json };
  // Settings > Customer data security (migration 0559).
  // CRM V2 isolation (migration 0560).
  crm_form_lookup: { Args: { p_phone: string }; Returns: Json };
  crm_form_verify_lookup: { Args: { p_phone: string }; Returns: Json };
  crm_form_verify: { Args: { p_client_id: string; p_phone: string | null; p_outcome: string; p_fields?: string[]; p_note?: string | null; p_form_template_id?: string | null }; Returns: Json };
  crm_walkin_take_over: { Args: { p_queue_id: string }; Returns: Json };
  settings_crm_integration_mode: { Args: Record<string, never>; Returns: Json };
  settings_crm_integration_mode_set: { Args: { p_mode: string; p_reason: string; p_expected_version: number }; Returns: Json };
  settings_customer_capture_problems: { Args: { p_limit?: number }; Returns: Json };
  settings_customer_capture_retry: { Args: { p_submission_id: string }; Returns: Json };
  settings_crm_v2_store: { Args: { p_action?: string; p_confirm?: string | null; p_reason?: string | null }; Returns: Json };
  settings_customer_security_overview: { Args: Record<string, never>; Returns: Json };
  settings_customer_security_log: { Args: { p_kind?: string | null; p_limit?: number; p_offset?: number }; Returns: Json };
  settings_customer_security_save_limits: { Args: { p_limits: Json }; Returns: Json };
  settings_customer_security_pause: { Args: { p_user_profile_id: string; p_reason: string }; Returns: Json };
  settings_customer_security_restore: { Args: { p_user_profile_id: string }; Returns: Json };
  // CRM V2 phase 3 (migration 0534): marketing consent.
  crm_v2_consent: { Args: { p_client_code: string; p_history_limit?: number }; Returns: Json };
  crm_v2_record_consent: {
    Args: { p_client_code: string; p_channels: string[]; p_purposes: string[]; p_status: string; p_method: string; p_effective_at?: string | null; p_note?: string | null };
    Returns: Json;
  };
  crm_gift_save: { Args: { p_request: Json }; Returns: Json };
  crm_gift_resolve: { Args: { p_entry_code: string; p_client_code: string }; Returns: Json };
  crm_gifts: { Args: { p_filters?: Json; p_offset?: number; p_limit?: number }; Returns: Json };
  crm_settings_save: { Args: { p_not_bought_from: string }; Returns: Json };
};
