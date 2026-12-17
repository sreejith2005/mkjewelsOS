import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { achievement, campaignTree, countActivities, derivedValue, financialYear, financialYearLabel, isFieldShown, percent, periodRange, safeCell, type ActivityRow } from "./calc";
import { FORMS, REPORTS, RATED_AREAS, SCORE_AREAS, label, tone } from "./model";

const sql = (name: string) => readFileSync(new URL(`../../../../supabase/migrations/${name}`, import.meta.url), "utf8");
const row = (over: Partial<ActivityRow>): ActivityRow => ({ id: "x", parent_id: null, name: "x", ref: "ACT-1", channel_id: "on", workstream_id: "inf", agency_id: null, sort_order: 1, is_leaf: true, is_eligible: true, is_overdue: false, execution_status: "in_progress", approval_status: "approved", budget: 100, actual: 10, ...over });

describe("counting activities", () => {
  const rows = [
    row({ id: "main", is_leaf: false, is_eligible: false, budget: 900, actual: 30 }),
    row({ id: "a", parent_id: "main", execution_status: "completed" }), row({ id: "b", parent_id: "main", is_overdue: true }),
    row({ id: "c", parent_id: "main", is_eligible: false, approval_status: "not_requested", execution_status: "not_started" }),
    row({ id: "d", parent_id: "main", is_eligible: false, execution_status: "cancelled" }), row({ id: "e", channel_id: "off", workstream_id: null, agency_id: "ag", execution_status: "blocked" }),
  ];
  it("counts approved leaves once and never their headings", () => {
    expect(countActivities(rows)).toEqual({ planned: 4, approved: 3, completed: 1, inProgress: 1, pending: 1, overdue: 1, completion: 33.3, budget: 400, actual: 40 });
  });
  it("shows no percentage when nothing is approved yet", () => {
    expect(countActivities([rows[3]!]).completion).toBeNull();
    expect(countActivities([]).budget).toBeNull();
  });
  it("puts every activity in exactly one branch of the tree, so each level adds up", () => {
    const tree = campaignTree("Women's Day", rows, (id) => ({ on: "Online", off: "Offline", inf: "Influencers", ag: "Barcode" })[id ?? ""] ?? "?");
    expect(tree.children.map((node) => [node.label, node.planned])).toEqual([["Online", 3], ["Offline", 1]]);
    const add = (node: typeof tree): number => node.children.length ? node.children.reduce((sum, child) => sum + add(child), 0) : node.planned;
    expect(add(tree)).toBe(tree.planned);
    expect(tree.children[1]!.children[0]!.label).toBe("Workstream not set");
    expect(tree.children[0]!.children[0]!.children[0]!.label).toBe("Internal team");
  });
});

describe("figures without data", () => {
  it("are null, never zero", () => {
    expect([percent(0, 0), percent(null, 5), percent(0, 5)]).toEqual([null, null, 0]);
    expect([achievement(100, null), achievement(null, 5), achievement(80, 100), achievement(200, 100, "lower")]).toEqual([null, null, 125, 200]);
    const ctr = { key: "ctr", label: "CTR", type: "derived", numerator: "clicks", denominator: "impressions", multiplier: 100 } as const;
    const figures = (clicks: number | null, impressions: number | null) => derivedValue(ctr, (key) => key === "clicks" ? clicks : impressions);
    expect([figures(5, 200), figures(5, 0), figures(null, 200), figures(0, 200)]).toEqual([2.5, null, null, 0]);
  });
});

describe("periods", () => {
  it("uses April to March", () => {
    expect([financialYear("2027-03-31"), financialYear("2027-04-01")]).toEqual([2026, 2027]);
    expect([financialYearLabel(2026), financialYearLabel(2099)]).toEqual(["2026-27", "2099-00"]);
    expect(periodRange("fy-2026")).toEqual({ from: "2026-04-01", to: "2027-03-31" });
    expect(periodRange("q-2026-1")).toEqual({ from: "2026-04-01", to: "2026-06-30" });
    expect(periodRange("q-2026-4")).toEqual({ from: "2027-01-01", to: "2027-03-31" });
    expect(periodRange("m-2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
  it("ignores what it does not know", () => {
    expect([periodRange(null), periodRange("2026-12-31..2026-12-01"), periodRange("fy-x")]).toEqual([null, null, null]);
    expect(periodRange("2026-12-01..2026-12-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
});

it("asks a conditional question only when its condition is met", () => {
  const field = { key: "why", label: "Why", type: "text", show_if: { field: "ok", equals: "No" } } as const;
  expect([isFieldShown(field, { ok: "No" }), isFieldShown(field, { ok: "Yes" }), isFieldShown(field, {})]).toEqual([true, false, false]);
});

it("keeps exported text from running as a formula", () => {
  expect([safeCell("=1+1"), safeCell("+91"), safeCell("Reel")]).toEqual(["'=1+1", "'+91", "Reel"]);
});

describe("the screen and the database agree", () => {
  const entities = new Map([...sql("0574_marketing_operations.sql").matchAll(/^\('([a-z_]+)', '[a-z_]+', '[a-z]+', '[^']+', '[a-z]+', '\{([a-z_,]+)\}'/gm)].map((match) => [match[1]!, match[2]!.split(",")]));
  it("offers only fields the database accepts", () => {
    expect(entities.size).toBeGreaterThan(25);
    for (const [entity, fields] of Object.entries(FORMS)) {
      expect(entities.has(entity), entity).toBe(true);
      expect(fields.map(([key]) => key).filter((key) => !entities.get(entity)!.includes(key)), entity).toEqual([]);
    }
  });
  it("offers only choices the tables allow", () => {
    const schema = sql("0573_marketing_foundation.sql");
    for (const fields of Object.values(FORMS)) for (const [key, , type] of fields) {
      if (!type.startsWith("pick:") || key === "month") continue;
      for (const option of type.slice(5).split(",")) expect(schema.includes(`'${option}'`), `${key}: ${option}`).toBe(true);
    }
  });
  it("lists only reports the database has", () => {
    const body = sql("0575_marketing_reporting.sql");
    for (const [, reports] of REPORTS) for (const [key] of reports) expect(body.includes(`'${key}'`) || /^(summary|kpi)_/.test(key), key).toBe(true);
  });
  it("knows every scoring area", () => {
    for (const area of SCORE_AREAS) expect(sql("0574_marketing_operations.sql")).toContain(`'${area}'`);
    for (const area of RATED_AREAS) expect(SCORE_AREAS as readonly string[]).toContain(area);
  });
});

it("says every status in words", () => {
  expect([label("in_progress"), label("awaiting_agency"), label(null)]).toEqual(["In progress", "Waiting for agency", "—"]);
  expect([tone("completed"), tone("in_progress"), tone("awaiting_approval"), tone("not_started"), tone("blocked")]).toEqual(["success", "warning", "gold", "neutral", "danger"]);
});
