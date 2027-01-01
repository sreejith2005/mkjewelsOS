// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_STAGE_LABELS, CUSTOMER_VERIFY_FIELD_LABELS, CUSTOMER_VERIFY_OUTCOME_LABELS, CUSTOMER_VERIFY_STATUS_LABELS, customerTag, formatPhone,
} from "@jewelos/core";
import { visitResultLabel } from "@jewelos/core/activityBrief";
import type { CustomerProfileRead } from "@jewelos/data/customers/api";
import { titleCase } from "@/lib/format";
import { appointmentLabel, channelLabel, followUpLabel, formatDate, formatDateTime, formatProfileDate } from "@/features/customers/format";

const mocks = vi.hoisted(() => ({
  access: { permissions: {} as Record<string, boolean> },
  read: vi.fn(), overview: vi.fn(), timeline: vi.fn(), tab: vi.fn(), family: vi.fn(), persona: vi.fn(), relations: vi.fn(), sources: vi.fn(), merges: vi.fn(), history: vi.fn(), review: vi.fn(), consent: vi.fn(),
}));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));
vi.mock("@jewelos/data/customers/crmV2", async (original) => ({
  ...await original<object>(), loadCrmV2Client360: mocks.overview, loadCrmV2Timeline: mocks.timeline, loadCrmV2Tab: mocks.tab, loadCrmV2Family: mocks.family, loadCrmClientPersona: mocks.persona,
  loadCrmV2Consent: mocks.consent, loadCrmClientOrders: () => Promise.resolve({ total: 0, rows: [] }), loadCrmV2Activity: () => Promise.reject(new Error("Not read here")),
}));
vi.mock("@/features/customers/api", async (original) => ({
  ...await original<object>(), loadCustomerProfileRead: mocks.read, loadCustomerRelationships: mocks.relations, loadCustomerFamilyLinks: () => Promise.resolve({ can_edit: false, links: [] }),
  loadCustomerSourcesSummary: mocks.sources, loadCustomerMerges: mocks.merges, loadCustomerEditHistory: mocks.history, setCustomerDataReview: mocks.review,
}));

import { pushCrmReturn, setPendingScroll } from "@/features/customers/crmSession";
import { resetCrmSessionState } from "@/features/customers/crmSessionReset";
import { CLIENT_TECHNICAL } from "@/features/customers/profileModel";
import { CUSTOMER_SOURCE_BASIS } from "@/features/customers/sourceWords";
import { Client360 } from "./Client360";

type CustomerSourceBasis = keyof typeof CUSTOMER_SOURCE_BASIS;
const REPO = resolve(import.meta.dirname, "../../../../..");
/** What the server really returned for a client with everything, made and checked by the pgTAP test of 0648 (synthetic). */
const full = JSON.parse(readFileSync(resolve(import.meta.dirname, "clientProfile.fixture.json"), "utf8")) as CustomerProfileRead;
type Json = null | string | number | boolean | readonly Json[] | { readonly [key: string]: Json };
const clone = <T,>(value: T): T => structuredClone(value);
type Loose = { overview: Record<string, any>; record: Record<string, any> };

/** Every value with its place, in the notation of the pgTAP contract (any key of a keyed object is "*"). */
const KEYED = new Set([".record.field_sources", ".record.standards", ".record.client.std_values", ".record.client.std_codes", ".record.client.std_status"]);
function leaves(value: Json, path = ""): { path: string; value: string | number | boolean | null; at: string }[] {
  const walk = (item: Json, where: string, at: string): ReturnType<typeof leaves> => {
    if (item === null || typeof item !== "object") return [{ path: where, value: item, at }];
    if (Array.isArray(item)) return item.flatMap((entry, index) => walk(entry, `${where}[]`, `${at}[${index}]`));
    return Object.entries(item).flatMap(([key, entry]) => walk(entry as Json, `${where}.${KEYED.has(where) ? "*" : key}`, `${at}.${key}`));
  };
  return walk(value, path, path);
}

/** Not shown as such, each with why. Anything else the server sends must be readable on the page. */
const NOT_SHOWN: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(CLIENT_TECHNICAL).map(([key, why]) => [`.record.client.${key}`, why])),
  ".overview.client.id": "row id", ".record.family.main_client_id": "row id", ".record.family.members[].client_id": "row id", ".record.referred_by.client_id": "row id", ".record.verification.evidence[].id": "row id",
  ".record.decisions.final[].id": "row id", ".record.decisions.hidden[].decision": "row id", ".record.decisions.final[].kind": "said by its label", ".record.decisions.hidden[].kind": "said by its label",
  ".record.decisions.version": "guards a save against a newer one",
  ".record.can_review_data": "shows the button", ".record.verification.can_verify": "shows the button", ".record.verification.evidence[].can_withdraw": "shows the button",
  ".record.answers[].field_key": "the label is shown", ".record.answers[].has_column": "how it is stored", ".record.answers[].is_current": "\"Shown now\"", ".record.answers[].needs_review": "\"to be checked\"",
  ".record.standards.*.code": "code of the value shown",
  ".overview.provenance.source": "the label is shown", ".overview.provenance.says_how": "steers the wording", ".overview.provenance.sheets[].source": "the tab is shown", ".overview.provenance.sheets[].label": "the tab is shown",
};
const READ: Readonly<Record<string, string>> = { unmapped: "not standardized yet", standardized: "standardized" };
/** Yes-or-no and coded values, in the words the page uses. */
const WORDS: Readonly<Record<string, (value: string | number | boolean) => string | null>> = {
  ".overview.provenance.basis": (value) => CUSTOMER_SOURCE_BASIS[value as CustomerSourceBasis], ".overview.provenance.sheets[].first": (value) => value ? "First" : null,
  ".overview.provenance.sheets[].contacts": (value) => value ? `${value} contact` : null, ".overview.provenance.sheets[].rows": (value) => value ? "Row" : null, ".overview.provenance.sheets[].rows_gone": (value) => value ? "no longer in the sheet" : null,
  ".overview.client.do_not_call": (value) => value ? "Do not call" : null,
  ".overview.client.archived": (value) => value ? "Archived" : null, ".record.archived": (value) => value ? "archived" : null, ".record.client.do_not_call": (value) => value ? "Do not call this customer" : null,
  ".overview.client.has_birthday": () => "Birthday on file", ".overview.client.has_anniversary": () => "Anniversary on file",
  ".record.phones[].is_valid": (value) => value ? null : "Not a valid number",
  ".record.data_review": () => "Moved into the main customer list", ".record.client.data_review": () => "Moved into the main customer list",
  ".record.phones[].kind": (value) => value === "primary" ? "Main · " : titleCase(String(value)), ".overview.client.phones[].kind": (value) => value === "primary" ? "Main · " : titleCase(String(value)),
  ".record.standards.*.status": (value) => READ[String(value)] ?? String(value), ".record.standards.*.readings[].status": (value) => (READ[String(value)] ?? String(value)).toLowerCase(),
  ".record.standards.*.readings[].method": (value) => value === "none" ? null : String(value),
  ".record.decisions.hidden[].arrived_later": (value) => value ? "Came from a sheet later" : null, ".record.decisions.hidden[].how": (value) => value === "removed" ? "Hidden by" : "Hidden since another value was confirmed",
  ".record.follow_ups[].status": (value) => ({ pending: "Open", done: "Done" })[String(value)] ?? "Cancelled",
};

function variants(path: string, value: string | number | boolean): string[] {
  if (typeof value === "number") return [value.toLocaleString("en-IN")];
  const text = String(value);
  const out: (string | null | undefined)[] = [text, titleCase(text)];
  if (/channel$|preference$/.test(path)) out.push(channelLabel(text));
  if (/follow_ups?(\[\])?\.kind$/.test(path)) out.push(followUpLabel(text));
  if (path === ".record.appointments[].type") out.push(appointmentLabel(text));
  if (path === ".record.appointments[].status") out.push(text.replace("_", " "));
  if (/outcome$/.test(path)) out.push(visitResultLabel(text));
  if (path === ".record.tags[]") out.push(customerTag(text).label);
  if (/^91\d{10}$/.test(text)) out.push(formatPhone(text));
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) out.push(formatDate(text), formatDateTime(text), formatProfileDate(text, true) ?? text);
  const label = (table: object) => (table as Record<string, string>)[text];
  out.push(...[CUSTOMER_STAGE_LABELS, CUSTOMER_DATA_PROBLEM_LABELS, CUSTOMER_VERIFY_OUTCOME_LABELS, CUSTOMER_VERIFY_STATUS_LABELS, CUSTOMER_VERIFY_FIELD_LABELS].map(label).filter((item) => item !== undefined));
  const byName = full.record.answers.find((answer) => answer.source === text)?.source_label ?? full.record.sheet_rows.find((item) => item.source === text)?.label;
  if (/source$/.test(path) && byName) out.push(byName);
  if (path === ".overview.client.customer_type" || path === ".overview.client.segment" || path === ".record.client.segment") out.push("Client");
  if (path === ".record.verification.evidence[].method" || path === ".record.verification.phones[].method") out.push("Checked by");
  return [...new Set(out)].filter((item): item is string => Boolean(item?.trim()));
}

const contact = (code: string) => ({ interaction_code: code, occurred_at: "2026-02-03T06:00:00Z", date_given: true, channel: "walk_in", purpose: "visit", outcome: null, result: "neutral", notes: null, branch: null, staff: null,
  source_label: null, process_name: null, fms_stage: null, has_interaction_form: false, bought: false, products: [] });
/** The other reads of the page, answering from the same client as the server would. */
function serve(profile: Loose) {
  const { overview, record } = profile;
  mocks.read.mockResolvedValue(profile);
  const rows: Record<string, unknown[]> = {
    visits: overview.recent_visit ? [contact(overview.recent_visit.interaction_code)] : [], purchases: overview.latest_purchase ? [contact(overview.latest_purchase.interaction_code)] : [], orders: [], forms_fms: [], enquiries: [],
    follow_ups: record.follow_ups.map((item: object) => ({ ...item, overdue: false, created_at: "2026-01-01T00:00:00Z" })), appointments: record.appointments, remarks: [],
  };
  mocks.tab.mockImplementation(async (_code: string, tab: string) => ({ total: rows[tab]!.length, rows: rows[tab] }));
  mocks.timeline.mockResolvedValue({ timezone: "Asia/Kolkata", total: 0, counts: { all: 0, purchase: 0, visit: 0, call: 0, message: 0, other: 0 }, entries: [] });
  mocks.persona.mockResolvedValue(null);
  mocks.family.mockResolvedValue({ household: record.family ? { household_code: record.family.household_code, members: record.family.members.map((item: any) => ({ client_code: item.client_code, name: item.name, is_main: false, is_this: item.client_code === record.client.client_code })) } : null,
    referred_by: null, referred_by_entries: [], referrals_given: [] });
  mocks.relations.mockResolvedValue({ client_code: record.client.client_code, household_code: record.family?.household_code ?? null, can_edit: false, members: [], counts: { total: 0, others: 0, confirmed: 0, imported: 0, possible: 0, archived_hidden: 0 }, possible: [], family_ids: [], referred_by: [], referred: [], history: [] });
  mocks.sources.mockResolvedValue([]); mocks.merges.mockResolvedValue([]); mocks.history.mockResolvedValue({ version: "1", items: [] });
}
const noConsent = { do_not_contact: false, statuses: [], history_total: 0, history: [] };
const allow = (...keys: string[]) => { mocks.access = { permissions: Object.fromEntries(keys.map((key) => [key, true])) }; };
const CODE = String(full.record.client.client_code);
const navigate = vi.fn((to: string) => window.history.pushState(null, "", to));
const open = (path = `/crm/clients/${CODE}`) => { window.history.replaceState(null, "", path); return render(<Client360 clientCode={path.split("/").at(-1)!} navigate={navigate} />); };
const TABS = ["Overview", "Orders", "Timeline", "Visits", "Purchases", "Enquiries", "Forms & FMS", "Follow-ups", "Family & referrals", "Sources & history"];
const tabButton = (name: string) => within(screen.getByRole("group", { name: "Client 360 view" })).getByRole("button", { name: new RegExp(`^${name.replace("&", "&")}`) });

/** All a person can read: each tab in turn, with everything that is folded opened. */
async function readWholePage(container: HTMLElement): Promise<string> {
  let text = "";
  for (const tab of TABS) {
    fireEvent.click(tabButton(tab));
    if (tab === "Sources & history") await screen.findByText("Every value each source gave");
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull());
    for (const button of screen.queryAllByRole("button", { expanded: false })) if (!button.hasAttribute("aria-haspopup")) fireEvent.click(button);
    text += ` ${tab} ${container.textContent}`;
  }
  return text;
}

beforeEach(() => { mocks.consent.mockResolvedValue(noConsent); resetCrmSessionState(); allow("crm.view", "customers.edit", "customers.merge", "customers.verify"); serve(clone(full) as unknown as Loose); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("the client profile holds every field", () => {
  it("knows every key the server sends", () => {
    const sql = readFileSync(resolve(REPO, "supabase/tests/0648_client_profile_one_opening.test.sql"), "utf8");
    const contract = sql.split("$contract$")[1]!.split(/\s+/).filter(Boolean).sort();
    const sent = [...new Set(leaves(full as unknown as Json).map((leaf) => leaf.path))].sort();
    expect(sent).toEqual(contract);
  });

  it("shows every value of both reads, or says why not", async () => {
    const { container } = open();
    await screen.findByRole("heading", { level: 1 });
    const text = (await readWholePage(container)).replace(/\s+/g, " ");
    const missing = leaves(full as unknown as Json).filter((leaf) => {
      if (leaf.value === null || leaf.value === "") return false;
      if (Object.keys(NOT_SHOWN).some((path) => leaf.path === path || leaf.path.startsWith(`${path}.`) || leaf.path.startsWith(`${path}[`))) return false;
      const word = WORDS[leaf.path];
      if (word) { const said = word(leaf.value); return said !== null && !text.includes(said); }
      return !variants(leaf.path, leaf.value).some((item) => text.includes(item.replace(/\s+/g, " ")));
    });
    expect(missing.map((leaf) => `${leaf.at} = ${leaf.value}`)).toEqual([]);
  });
});

const edited = (change: (profile: Loose) => void) => { const profile = clone(full) as unknown as Loose; change(profile); serve(profile); return profile; };
const heading = () => screen.findByRole("heading", { level: 1 });

describe("the client profile", () => {
  it("shows a field nobody has placed yet under Other details", async () => {
    edited((profile) => { profile.record.client.ring_size = "Zqp 14"; profile.record.loyalty_points = 0; });
    open(); await heading();
    const other = screen.getByRole("region", { name: "Other details" });
    expect(within(other).getByText("Ring Size").nextElementSibling?.textContent).toBe("Zqp 14");
    expect(within(other).getByText("Loyalty Points").nextElementSibling?.textContent).toBe("0");
  });

  it("keeps filled fields open, counts the empty ones, and says every other value with its source and date", async () => {
    edited((profile) => {
      profile.record.answers = profile.record.answers.filter((item: any) => item.field_key !== "gender" && item.field_key !== "testimonial");
      delete profile.record.standards.gender; profile.record.client.gender = null;
      profile.record.answers.push({ field_key: "testimonial", label: "Testimonial", value: "No", source: "runo", source_label: "Runo calling", observed_at: "2026-02-03T06:00:00Z", is_current: true, needs_review: false, has_column: true });
    });
    open(); await heading();
    const personal = screen.getByRole("region", { name: "Personal" });
    expect(within(personal).queryByText("Gender")).toBeNull();
    expect(within(screen.getByRole("region", { name: "Feedback and reviews" })).getByText("No")).toBeTruthy();
    const all = screen.getByRole("button", { name: /^Show all \d+ empty fields$/, pressed: false });
    fireEvent.click(within(personal).getByRole("button", { name: /^Show \d+ empty fields?$/ }));
    expect(within(personal).getByText("Gender")).toBeTruthy();
    fireEvent.click(all);
    expect(screen.getByRole("button", { name: "Hide all empty fields", pressed: true })).toBeTruthy();
    // Its best place is with who they are, once on the page.
    expect(within(personal).queryByText("Occupation")).toBeNull();
    const others = within(screen.getByRole("region", { name: "Who they are" })).getByRole("button", { name: /^Occupation: show \d+ other values?$/ });
    fireEvent.click(others);
    expect(others.closest("dd")!.textContent).toMatch(/zqp occupation .*(Runo calling|Store walk-in form), \d+ \w+ 20\d\d/i);
  });

  it("is clean for a client with almost nothing: no name, no number, archived, do not contact", async () => {
    edited((profile) => {
      const { client } = profile.record;
      for (const key of Object.keys(client)) if (!["id", "client_code", "referral_code", "created_at", "updated_at", "book"].includes(key)) client[key] = Array.isArray(client[key]) ? [] : null;
      Object.assign(client, { do_not_call: true, interaction_count: 0, successful_interaction_count: 0, segment: "lead", lifecycle_stage: "lead" });
      Object.assign(profile.record, { tags: [], names: [], phones: [], identifiers: [], answers: [], standards: {}, field_sources: {}, family: null, referred_by: null, possibly_same_as: [], follow_ups: [], appointments: [], products: [],
        sheet_rows: [], data_problems: [], data_review: null, archived: true, archive_reason: "do_not_contact", needs_review_count: 0, verification: { status: null, verified_at: null, phones: [], verified_phones: [], wrong_phones: [], evidence: [], evidence_total: 0, can_verify: false } });
      Object.assign(profile.overview.client, { name: null, phones: [], city: null, locality: null, state: null, pincode: null, archived: true, archive_reason: "do_not_contact", do_not_call: true, last_contacted_at: null, first_seen_at: null, original_source: null, verify_status: null });
      Object.assign(profile.overview, { categories: [], branches: [], recent_visit: null, latest_purchase: null, next_follow_up: null });
      Object.assign(profile.overview.journey, { total: 0, first_interaction_at: null, latest_interaction_at: null, last_purchase_at: null, follow_ups: 0, open_follow_ups: 0, branches_visited: 0, counts: { purchase: 0, visit: 0, call: 0, message: 0, other: 0 } });
    });
    const { container } = open();
    expect((await heading()).textContent).toBe("Name not given");
    expect(screen.getByText(/Do not contact this customer/)).toBeTruthy();
    const text = await readWholePage(container);
    expect(text).not.toMatch(/undefined|null|NaN|Invalid Date|\[object/);
    // An archived client is not merged; no number, no call.
    expect(screen.queryByRole("button", { name: "Call" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["All details"]);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("is the same page at both addresses, and its links stay at the address it was opened from", async () => {
    const first = open(`/crm/clients/${CODE}`); await heading();
    const one = first.container.textContent;
    first.unmount();
    const second = open(`/crm/master/c/${CODE}`); await heading();
    await waitFor(() => expect(second.container.textContent).toBe(one));
    expect(screen.queryByText("Full record and edits")).toBeNull(); expect(screen.queryByText("Client 360")).toBeNull();
    fireEvent.click(tabButton("Family & referrals"));
    fireEvent.click((await screen.findAllByRole("button", { name: full.record.referred_by!.name! }))[0]!);
    expect(navigate).toHaveBeenCalledWith(`/crm/master/c/${full.record.referred_by!.client_code}`);
  });

  it("goes back to where it was opened from, and returns to the tab and place it was left at", async () => {
    pushCrmReturn("/crm/master/review", `/crm/clients/${CODE}`, "Review duplicates");
    const page = open(); await heading();
    expect(screen.getByRole("button", { name: "Back to Review duplicates" })).toBeTruthy();
    fireEvent.click(tabButton("Enquiries"));
    const product = full.record.products[0]!;
    fireEvent.click(await screen.findByRole("button", { name: `Open interaction ${product.interaction_code}` }));
    expect(navigate).toHaveBeenCalledWith(`/crm/master/i/${product.interaction_code}`);
    page.unmount();
    const scrolled = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    Object.defineProperty(document.documentElement, "scrollHeight", { value: 9000, configurable: true });
    setPendingScroll(`/crm/clients/${CODE}`, 640);
    open(); await heading();
    expect(tabButton("Enquiries").getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(scrolled).toHaveBeenCalledWith({ top: 640 }));
    scrolled.mockRestore();
  });

  it("reads the client once, a tab only when opened, and keeps a section's failure in that section", async () => {
    open(); await heading();
    expect(mocks.read).toHaveBeenCalledTimes(1);
    for (const read of [mocks.tab, mocks.family, mocks.relations, mocks.sources, mocks.merges, mocks.history]) expect(read.mock.calls.filter((call) => call[1] !== "remarks")).toEqual([]);
    mocks.tab.mockRejectedValueOnce(new Error("Visits are away"));
    fireEvent.click(tabButton("Visits"));
    expect(await screen.findByText("Visits are away")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: `Open interaction ${full.overview.recent_visit!.interaction_code}` })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
  });

  it("offers only what the person may do, and moves a client with a data problem back to the main list", async () => {
    allow("crm.view");
    edited((profile) => { profile.record.data_review = null; profile.record.verification.can_verify = false; });
    const page = open(); await heading();
    for (const name of ["More", "Edit", "Correct the name", "Record a check"]) expect(screen.queryByRole("button", { name })).toBeNull();
    fireEvent.click(tabButton("Sources & history"));
    await screen.findByText("Every value each source gave");
    expect(mocks.history).not.toHaveBeenCalled();
    mocks.review.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Move to main list" }));
    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
    expect(mocks.review).toHaveBeenCalledWith(CODE, true);
    page.unmount();
  });

  it("opens the client a merged one went into, in place, and says when there is no such client", async () => {
    mocks.read.mockResolvedValue({ merged_into: "MKC-777777" });
    const page = open("/crm/master/c/MKC-900001");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/crm/master/c/MKC-777777"));
    page.unmount();
    mocks.read.mockRejectedValue(new Error("Client not found"));
    open("/crm/clients/MKC-404404");
    expect(await screen.findByText("Customer not found")).toBeTruthy();
  });

  it("says at the top what the closed parts would hide: do not call, refusals, a wrong number", async () => {
    edited((profile) => { profile.record.client.do_not_call = true; profile.record.verification.phones = [{ ...profile.record.verification.phones[0], outcome: "wrong_number" }]; });
    mocks.consent.mockResolvedValue({ ...noConsent, statuses: [{ channel: "whatsapp", purpose: "offers", status: "opted_out" }, { channel: "sms", purpose: "offers", status: "opted_in" }] });
    open(); await heading();
    const top = await screen.findByTestId("client-attention");
    expect([...top.querySelectorAll("li > span")].map((item) => item.textContent)).toEqual(["Asked for no WhatsApp offers.", "A number was found wrong."]);
    const summary = screen.getByRole("region", { name: "Client summary" });
    for (const notice of [top, screen.getByText("Do not call this customer.")]) expect(notice.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The table itself is closed at the bottom; "See" opens it.
    expect(screen.queryByTestId("crm-v2-consent")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See more: Asked for no WhatsApp offers." }));
    expect(screen.getByTestId("crm-v2-consent")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Marketing consent/ }).getAttribute("aria-expanded")).toBe("true");
  });

  it("warns when it is not known whether they refused, and asks again", async () => {
    mocks.consent.mockRejectedValue(new Error("Away"));
    open(); await heading();
    const line = await screen.findByText(/Do not send offers until it is/);
    mocks.consent.mockResolvedValue(noConsent);
    fireEvent.click(within(line.closest("li")!).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/Do not send offers until it is/)).toBeNull());
  });

  it("opens what a tile and a bold part of the summary rest on", async () => {
    open(); await heading();
    const tiles = screen.getByTestId("client-tiles");
    fireEvent.click(within(tiles).getByRole("button", { name: /^Calls/ }));
    expect(tabButton("Timeline").getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(mocks.timeline).toHaveBeenCalledWith(CODE, expect.objectContaining({ kind: "call" }), 0));
    fireEvent.click(await within(screen.getByRole("region", { name: "Client summary" })).findByRole("button", { name: /^bought/ }));
    expect(tabButton("Purchases").getAttribute("aria-pressed")).toBe("true");
  });

  it("has its headings in order", async () => {
    const { container } = open(); await heading();
    await screen.findByText("History with us");
    const levels = [...container.querySelectorAll("h1,h2,h3,h4")].map((item) => Number(item.tagName[1]));
    expect(levels[0]).toBe(1);
    levels.forEach((level, index) => { if (index) expect(level - levels[index - 1]!).toBeLessThanOrEqual(1); });
    expect(levels.filter((level) => level === 1)).toHaveLength(1);
  });
});
