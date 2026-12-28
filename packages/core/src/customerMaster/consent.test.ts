import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  consentRefusals,
  MARKETING_CONSENT_CHANNELS, MARKETING_CONSENT_METHODS, MARKETING_CONSENT_PURPOSES,
  consentAllowed, describeConsentDecision, marketingConsentProblem, type MarketingConsentRequest,
} from "./consent";

const ok: MarketingConsentRequest = { channels: ["whatsapp"], purposes: ["offers"], status: "opted_in", method: "in_person", day: "2026-12-10", note: "" };

describe("marketing consent rules", () => {
  it("says what was refused, and only that", () => {
    const row = (channel: string, purpose: string, status: "opted_in" | "opted_out" | "not_asked" = "opted_out") => ({ channel, purpose, status });
    expect(consentRefusals([row("whatsapp", "offers"), row("sms", "offers", "opted_in"), row("email", "offers", "not_asked")])).toEqual(["Asked for no WhatsApp offers."]);
    expect(consentRefusals([row("whatsapp", "offers"), row("sms", "offers"), ...MARKETING_CONSENT_PURPOSES.map((purpose) => row("call", purpose))])).toEqual(["Asked for no WhatsApp and SMS offers.", "Asked for no phone marketing."]);
    expect(consentRefusals(MARKETING_CONSENT_CHANNELS.flatMap((channel) => MARKETING_CONSENT_PURPOSES.map((purpose) => row(channel, purpose))))).toEqual(["Asked for no marketing messages at all."]);
    expect(consentRefusals([])).toEqual([]);
  });

  it("allows only an agreement, never Not asked, never on the do not contact list", () => {
    expect(consentAllowed("opted_in", false)).toBe(true);
    expect(consentAllowed("not_asked", false)).toBe(false);
    expect(consentAllowed("opted_out", false)).toBe(false);
    expect(consentAllowed("opted_in", true)).toBe(false);
  });

  it("checks a decision before it is sent", () => {
    expect(marketingConsentProblem(ok, "2026-12-10")).toBeNull();
    expect(marketingConsentProblem({ ...ok, status: null }, "2026-12-10")).toMatch(/agreed or opted out/);
    expect(marketingConsentProblem({ ...ok, channels: [] }, "2026-12-10")).toMatch(/channel/);
    expect(marketingConsentProblem({ ...ok, purposes: [] }, "2026-12-10")).toMatch(/kind of message/);
    expect(marketingConsentProblem({ ...ok, method: null }, "2026-12-10")).toMatch(/how the customer told us/);
    expect(marketingConsentProblem({ ...ok, method: "other", note: "  " }, "2026-12-10")).toBe("Say how the customer told us.");
    expect(marketingConsentProblem({ ...ok, method: "other", note: "At the exhibition desk" }, "2026-12-10")).toBeNull();
    expect(marketingConsentProblem({ ...ok, note: "x".repeat(501) }, "2026-12-10")).toMatch(/500/);
    expect(marketingConsentProblem({ ...ok, day: "2026-12-11" }, "2026-12-10")).toMatch(/future/);
    expect(marketingConsentProblem({ ...ok, day: "2021-12-09" }, "2026-12-10")).toMatch(/five years/);
    expect(marketingConsentProblem({ ...ok, day: "2021-12-10" }, "2026-12-10")).toBeNull();
  });

  it("describes a decision in the order the screen shows", () => {
    expect(describeConsentDecision("opted_in", ["sms", "whatsapp"], ["greetings", "offers"])).toBe("Agreed to WhatsApp and SMS for Offers and Greetings");
    expect(describeConsentDecision("opted_out", ["call", "email", "sms"], ["events"])).toBe("Opted out of SMS, Phone call and Email for Events");
  });

  it("matches the database's lists (migration 0534)", () => {
    const sql = readFileSync(new URL("../../../../supabase/migrations/0534_crm_v2_marketing_consent.sql", import.meta.url), "utf8");
    const list = (column: string) => {
      const match = new RegExp(`${column} text not null check \\(${column} in \\(([^)]*)\\)\\)`).exec(sql);
      return (match?.[1] ?? "").split(",").map((item) => item.trim().replace(/'/g, "")).sort();
    };
    expect(list("channel")).toEqual([...MARKETING_CONSENT_CHANNELS].sort());
    expect(list("purpose")).toEqual([...MARKETING_CONSENT_PURPOSES].sort());
    expect(list("method")).toEqual([...MARKETING_CONSENT_METHODS].sort());
  });
});
