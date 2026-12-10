import {
  type ExecutorContext,
  type ToolArgs,
  type ToolOutcome,
  argText,
  isOutcome,
  isRecord,
  kiaraRangeOrNull,
  num,
  outcomeForError,
  records,
  text,
} from "./shared.ts";

/**
 * `get_customer_verification` mirrors the CRM's Verified data page
 * (`customer_verification_overview`, migration 0527), called as the asker, so
 * the CRM switch, crm.view and the asker's franchises decide what is counted.
 * Counts and staff names only: never a customer's name, number or code. It only
 * reads.
 */
export async function getCustomerVerification(context: ExecutorContext, args: ToolArgs): Promise<ToolOutcome> {
  const range = kiaraRangeOrNull(args, context);
  if (isOutcome(range)) return range;
  const method = argText(args, "method");
  const filters: Record<string, string> = { franchise: "all" };
  if (method === "staff" || method === "trusted_source") filters.method = method;
  if (range) { filters.from = range.from; filters.to = range.to; }
  const { data, error } = await context.actor.rpc("customer_verification_overview", { p_filters: filters });
  if (error) return outcomeForError(error);
  if (!isRecord(data)) return { result: { error: "unavailable", message: "The counts could not be read." }, isError: true };
  const byMethod = isRecord(data.by_method) ? data.by_method : {};
  return {
    result: {
      ...(range ? { period: { from: range.from, to: range.to } } : {}),
      method: filters.method ?? "any",
      counts_only_checks_of_this_kind_or_period: data.filtered_by_evidence === true,
      customers: num(data.customers),
      numbers: num(data.numbers),
      verified: num(data.verified),
      number_verified: num(data.number_verified),
      needs_checking: num(data.needs_check),
      wrong_number_customers: num(data.wrong_number_customers),
      not_verified_yet: num(data.not_verified),
      verified_numbers: num(data.verified_numbers),
      wrong_numbers: num(data.wrong_numbers),
      do_not_contact: num(data.do_not_contact),
      verified_by_staff_checks: num(byMethod.staff),
      verified_by_trusted_sheets: num(byMethod.trusted_source),
      trusted_sheets: num(data.trusted_sheets),
      by_staff: records(data.by_employee).slice(0, 15).map((row) => ({
        name: text(row.name), customers_verified: num(row.customers), numbers_verified: num(row.numbers), wrong_numbers_found: num(row.wrong_numbers), checks: num(row.checks),
      })),
      by_sheet: records(data.by_sheet).slice(0, 15).map((row) => ({ sheet: text(row.label), customers_verified: num(row.customers) })),
      by_week: records(data.weeks).slice(-12).map((row) => ({ week_starting: text(row.week), by_staff: num(row.staff), by_trusted_sheets: num(row.trusted_source) })),
    },
    isError: false,
  };
}
