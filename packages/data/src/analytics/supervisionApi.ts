import { getSupabase } from "@jewelos/api-client/client";
import { parseFollowUpReport, type FollowUpReport } from "@jewelos/core/analytics/followUps";
import {
  parseFollowUpSlotReport,
  parseSupervisionOptions,
  parseSupervisionPayload,
  parseSupervisionRecordPage,
  supervisionContext,
  type FollowUpSlotReport,
  type SupervisionFilter,
  type SupervisionOptions,
  type SupervisionPayload,
  type SupervisionRecordPage,
  type SupervisionSelector,
} from "@jewelos/core/analytics/supervision";

/**
 * Process Coordinator supervision reads (migration 0497). Aggregate first; records load only
 * when a count is opened. Each call takes an AbortSignal so a superseded filter is cancelled.
 */

export async function fetchSupervision(filter: SupervisionFilter, signal?: AbortSignal): Promise<SupervisionPayload> {
  const request = getSupabase().rpc("get_supervision_dashboard_v1", { p_context: supervisionContext(filter) });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parseSupervisionPayload(data);
}

export async function fetchSupervisionRecords(
  query: { filter: SupervisionFilter; selector: SupervisionSelector; offset?: number | undefined; limit?: number | undefined },
  signal?: AbortSignal,
): Promise<SupervisionRecordPage> {
  const request = getSupabase().rpc("get_supervision_records_v1", {
    p_context: supervisionContext(query.filter),
    p_bucket: query.selector,
    p_offset: query.offset ?? 0,
    p_limit: query.limit ?? 25,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parseSupervisionRecordPage(data);
}

export async function fetchSupervisionOptions(signal?: AbortSignal): Promise<SupervisionOptions> {
  const request = getSupabase().rpc("get_supervision_options_v1");
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parseSupervisionOptions(data);
}

/** Follow-up slots per Process Coordinator for the same filter (migration 0598). */
export async function fetchFollowUpSlots(filter: SupervisionFilter, signal?: AbortSignal): Promise<FollowUpSlotReport> {
  const request = getSupabase().rpc("get_pc_follow_up_slots_v1", { p_context: supervisionContext(filter) });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parseFollowUpSlotReport(data);
}

/** Follow-ups on each supervised task, by coordinator and by employee, for the same filter (0613). */
export async function fetchSupervisionFollowUps(filter: SupervisionFilter, signal?: AbortSignal): Promise<FollowUpReport> {
  const request = getSupabase().rpc("get_supervision_follow_ups_v1", { p_context: supervisionContext(filter) });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return parseFollowUpReport(data);
}
