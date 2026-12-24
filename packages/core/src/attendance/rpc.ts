import type { Json } from "../database.types";

/** The Attendance functions of migration 0587, kept apart from the generated types like the Marketing ones. */
export type AttendanceFunctions = {
  attendance_approver_remove: { Args: { p_id: string }; Returns: undefined };
  attendance_approver_save: { Args: { p_approver: string; p_branch?: string; p_department?: string }; Returns: string };
  attendance_on_duty_save: { Args: { p_from: string; p_place: string; p_reason: string; p_to: string }; Returns: string };
  attendance_start_save: { Args: { p_day: string }; Returns: undefined };
  attendance_day_override: { Args: { p_day: string; p_kind: string | null; p_note?: string; p_user: string }; Returns: undefined };
  attendance_days: { Args: { p_from: string; p_to: string; p_user: string | null }; Returns: Json };
  attendance_face_check_seen: { Args: { p_id: string }; Returns: undefined };
  attendance_face_decide: { Args: { p_action: string; p_user: string }; Returns: undefined };
  attendance_face_mode_save: { Args: { p_mode: string }; Returns: undefined };
  attendance_face_photo: { Args: { p_check?: string; p_user?: string }; Returns: string | null };
  attendance_face_register: { Args: { p_agreed: boolean; p_photo: string; p_samples: Json }; Returns: undefined };
  attendance_face_review: { Args: { p_user?: string }; Returns: Json };
  attendance_face_state: { Args: Record<PropertyKey, never>; Returns: Json };
  attendance_holiday_remove: { Args: { p_id: string }; Returns: undefined };
  attendance_holiday_save: { Args: { p_branch?: string; p_day: string; p_name: string }; Returns: string };
  attendance_home: { Args: Record<PropertyKey, never>; Returns: Json };
  attendance_location_remove: { Args: { p_id: string }; Returns: undefined };
  attendance_location_save: { Args: { p: Json }; Returns: string };
  attendance_payslips: { Args: { p_user?: string }; Returns: Json };
  attendance_people: { Args: { p_branch?: string }; Returns: Json };
  attendance_people_enrol: { Args: { p_branch: string }; Returns: number };
  attendance_person_save: { Args: { p: Json; p_user: string }; Returns: undefined };
  attendance_punch: { Args: { p_accuracy: number | null; p_face?: Json; p_kind: string; p_latitude: number; p_longitude: number; p_note?: string }; Returns: Json };
  attendance_presence: { Args: { p_day?: string }; Returns: Json };
  attendance_register: { Args: { p_branch?: string; p_from: string; p_to: string }; Returns: Json };
  attendance_request_cancel: { Args: { p_id: string }; Returns: undefined };
  attendance_request_decide: { Args: { p_approve: boolean; p_id: string; p_note?: string }; Returns: undefined };
  attendance_request_save: { Args: { p_check_in: string | null; p_check_out: string | null; p_date: string; p_reason: string }; Returns: string };
  attendance_requests: { Args: { p_status?: string; p_view: string }; Returns: Json };
  attendance_salary: { Args: { p_branch?: string; p_month: string }; Returns: Json };
  attendance_salary_publish: { Args: { p_month: string; p_users: string[] }; Returns: number };
  attendance_settings_save: { Args: { p: Json }; Returns: undefined };
  attendance_setup: { Args: Record<PropertyKey, never>; Returns: Json };
};
