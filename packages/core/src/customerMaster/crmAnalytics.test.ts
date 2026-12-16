import { describe, expect, it } from "vitest";
import { crmFindings, crmLowConversionCategories, crmMonthChoices, crmMonthRange, crmRate, crmRateText, crmServerFilters } from "./crmAnalytics";

const row = (label: string, clients: number, buyers: number, leads = 0) => ({ key: label.toUpperCase(), label, clients, buyers, leads });

describe("the dashboard's filters", () => {
  it("sends only what is chosen, and one person in the filter the dashboard always had", () => {
    expect(crmServerFilters({ period: "this_month", from: "2026-01-01", to: "2026-01-02", lists: { crms: ["u1"], salespeople: ["s1"], cities: [] }, choices: { buyer: "" } }))
      .toEqual({ period: "this_month", crm: "u1", salesperson: "s1" });
    expect(crmServerFilters({ period: "custom", from: "2026-11-01", to: "2026-11-30", lists: { crms: ["u1", "u2"], cities: ["PUNE"], branches: ["b1"] }, choices: { client_type: "new" } }))
      .toEqual({ period: "custom", from: "2026-11-01", to: "2026-11-30", crms: ["u1", "u2"], cities: ["PUNE"], branches: ["b1"], client_type: "new" });
  });

  it("turns a month or a year into its first and last day", () => {
    expect(crmMonthRange("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(crmMonthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(crmMonthRange("2026")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(crmMonthRange("2026-13")).toBeNull();
    expect(crmMonthChoices("2026-02-10", 4)).toEqual(["2026-02", "2026-01", "2025-12", "2025-11"]);
  });
});

describe("rates and findings", () => {
  it("has no rate when there is nobody", () => {
    expect([crmRate(1, 3), crmRate(0, 4), crmRate(0, 0)]).toEqual([33.3, 0, null]);
    expect(crmRateText(0, 0)).toBe("–");
  });

  it("names a category only with enough viewers and a rate under the overall one", () => {
    const rows = [{ label: "Necklace", viewed: 40, bought: 2 }, { label: "Rings", viewed: 30, bought: 15 }, { label: "Anklets", viewed: 3, bought: 0 }];
    expect(crmLowConversionCategories(rows).map((item) => item.label)).toEqual(["Necklace"]);
    expect(crmLowConversionCategories([rows[0]!])).toEqual([]);
  });

  it("answers from the counts, leaves out existing customers as a source, and never ranks a handful of people", () => {
    const findings = crmFindings({
      totals: { clients: 60, new_clients: 45, existing_clients: 15, nbd_buyers: 9, ncrr_buyers: 9, non_buyers: 30, sales: 20 },
      dims: { source: [row("Existing Customer", 30, 25), row("Instagram", 20, 8), row("Website", 10, 6), row("Pinterest", 2, 2), { key: "NONE", label: "Not recorded", clients: 50, buyers: 40, leads: 0 }], city: [row("Mumbai", 40, 12)] },
      reasons: [{ label: "Pricing Issue", clients: 12 }], categories: [{ label: "Necklace", viewed: 40, bought: 0 }, { label: "Rings", viewed: 30, bought: 15 }], referrals: { sales: 5 },
    });
    const text = Object.fromEntries(findings.map((item) => [item.title, item.text]));
    expect(text["Best converting source"]).toBe("Website: 6 of 10 clients bought (60%).");
    expect(text["Source with the most buyers"]).toBe("Instagram: 8 buyers from 20 clients.");
    expect(text["New and existing clients"]).toBe("75% new, 25% existing. New clients bought 20% of the time, existing clients 60%.");
    expect(text["Main reason for not buying"]).toBe("Pricing Issue: 12 of 30 non-buyers (40%).");
    expect(text["High interest, low conversion"]).toBe("Necklace: 40 clients saw it and none bought.");
    expect(text["Business from referrals"]).toBe("5 of 20 purchases (25%) were by referred clients.");
    expect(crmFindings({ totals: {}, dims: {}, reasons: [], categories: [], referrals: { sales: 0 } })).toEqual([]);
  });
});
