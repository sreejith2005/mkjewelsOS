import type { SalesRubricDimension } from "./score";

/** MK Sales Score v2: the areas and weights of v1 with the steps each is judged on. Seeded by migration 0650 (salesScore.test.ts checks parity). */
export const MK_SALES_RUBRIC: readonly SalesRubricDimension[] = [
  { key: "greeting_sop", label: "Greeting & SOP", weight: 15, description: "Welcome, introduction, hospitality and the MK Jewels opening steps.",
    checks: [{ key: "warm_greeting", label: "Warm greeting at the start" }, { key: "brand_intro", label: "Introduced self and MK Jewels" }, { key: "hospitality", label: "Offered water or seating" }, { key: "farewell", label: "Polite goodbye" }] },
  { key: "product_knowledge", label: "Product Knowledge", weight: 20, description: "Accurate gold, diamond, purity, certification, making-charge and design facts.",
    checks: [{ key: "design_explained", label: "Explained the design and where to wear it" }, { key: "craftsmanship", label: "Explained how it is made" }, { key: "purity", label: "Explained gold karat and diamond quality" }, { key: "certification", label: "Explained hallmark and certificate" }] },
  { key: "needs_discovery", label: "Needs Discovery & Listening", weight: 15, description: "Asks about occasion, budget, preferences and listens before recommending.",
    checks: [{ key: "occasion_asked", label: "Asked the occasion and who it is for" }, { key: "budget_asked", label: "Asked the budget" }, { key: "listening", label: "Listened before recommending" }] },
  { key: "objection_handling", label: "Objection Handling", weight: 15, description: "Responds to clear customer resistance. Not applicable when no objection was raised.",
    checks: [{ key: "concern_acknowledged", label: "Acknowledged the concern" }, { key: "concern_answered", label: "Answered it with facts" }] },
  { key: "pricing_value", label: "Pricing & Value Communication", weight: 10, description: "Explains price, making charges, exchange and value transparently. A price question is not an objection.",
    checks: [{ key: "price_breakup", label: "Explained price and making charges" }, { key: "exchange_buyback", label: "Explained exchange and buyback" }, { key: "value_first", label: "Showed value before a discount" }] },
  { key: "closing_follow_up", label: "Closing & Follow-up", weight: 15, description: "Moves toward a decision or agrees a concrete next step.",
    checks: [{ key: "asked_to_buy", label: "Asked for the decision" }, { key: "next_step", label: "Agreed a next step" }, { key: "contact_taken", label: "Took contact details" }] },
  { key: "personalization_empathy", label: "Personalization & Empathy", weight: 10, description: "Adapts to the customer; a different but working style is not a failure.",
    checks: [{ key: "asked_name", label: "Asked and used the customer name" }, { key: "options_fit", label: "Showed options that fit the need" }, { key: "matching_piece", label: "Suggested a matching piece" }] },
];
export const MK_SALES_MIN_ASSESSED_WEIGHT = 50;

/** Same rules as recording_valid_rubric_dimensions in SQL. */
export function validateSalesRubric(dimensions: readonly SalesRubricDimension[]): readonly string[] {
  const errors: string[] = [];
  if (dimensions.length < 1 || dimensions.length > 12) errors.push("dimension_count");
  const keys = new Set<string>();
  const checks = new Set<string>();
  let total = 0;
  for (const dimension of dimensions) {
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(dimension.key)) errors.push(`invalid_key:${dimension.key}`);
    if (keys.has(dimension.key)) errors.push(`duplicate_key:${dimension.key}`);
    keys.add(dimension.key);
    if (dimension.label.length < 1 || dimension.label.length > 80) errors.push(`invalid_label:${dimension.key}`);
    if (!Number.isInteger(dimension.weight) || dimension.weight < 1 || dimension.weight > 100) errors.push(`invalid_weight:${dimension.key}`);
    if (dimension.description !== undefined && dimension.description.length > 500) errors.push(`invalid_description:${dimension.key}`);
    if ((dimension.checks?.length ?? 0) > 8) errors.push(`too_many_checks:${dimension.key}`);
    for (const check of dimension.checks ?? []) {
      if (!/^[a-z][a-z0-9_]{1,39}$/.test(check.key) || check.label.length < 1 || check.label.length > 80) errors.push(`invalid_check:${check.key}`);
      if (checks.has(check.key)) errors.push(`duplicate_check:${check.key}`);
      checks.add(check.key);
    }
    total += dimension.weight;
  }
  if (total !== 100) errors.push("weights_must_total_100");
  return errors;
}
