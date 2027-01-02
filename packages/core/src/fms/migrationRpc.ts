import type { Json } from "../database.types";

/** Data migration (migration 0685). */
export type FmsMigrationFunctions = {
  append_fms_migration_leftovers: { Args: { p_batch_id: string; p_first: number; p_rows: Json }; Returns: number };
  append_fms_migration_records: { Args: { p_batch_id: string; p_first: number; p_records: Json }; Returns: number };
  begin_fms_migration: { Args: { p_batch_id: string; p_file_name: string; p_flow_id: string; p_mapping: Json; p_total_records: number; p_total_rows: number }; Returns: string };
  get_fms_migration: { Args: { p_batch_id: string; p_offset?: number; p_status?: string }; Returns: Json };
  get_fms_migration_source: { Args: { p_instance_id: string }; Returns: Json };
  list_fms_migrations: { Args: { p_flow_id: string }; Returns: Json };
  prepare_fms_migration: { Args: { p_batch_id: string }; Returns: Json };
  retry_fms_migration: { Args: { p_batch_id: string }; Returns: Json };
  run_fms_migration: { Args: { p_batch_id: string; p_limit?: number }; Returns: Json };
  undo_fms_migration: { Args: { p_batch_id: string; p_confirmation: string; p_limit?: number }; Returns: Json };
};
