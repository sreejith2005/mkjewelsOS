// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerEditForm } from "@jewelos/core";
import type { CustomerProfileRead } from "@jewelos/data/customers/api";

const mocks = vi.hoisted(() => ({ access: { permissions: {} as Record<string, boolean> }, read: vi.fn(), form: vi.fn(), values: vi.fn(), levels: vi.fn(), save: vi.fn(), undo: vi.fn(), wide: true }));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));
vi.mock("@/lib/useMediaQuery", () => ({ useMediaQuery: () => mocks.wide }));
vi.mock("@jewelos/data/customers/crmV2", async (original) => ({
  ...await original<object>(), loadCrmV2Timeline: () => Promise.resolve({ timezone: "", total: 0, counts: {}, entries: [] }), loadCrmV2Tab: () => Promise.resolve({ total: 0, rows: [] }),
  loadCrmClientPersona: () => Promise.resolve(null), loadCrmV2Consent: () => Promise.resolve({ statuses: [], history: [] }), loadCrmV2Activity: () => Promise.reject(new Error("Not read here")),
}));
vi.mock("@/features/customers/api", async (original) => ({
  ...await original<object>(), loadCustomerProfileRead: mocks.read, loadCustomerEditForm: mocks.form, loadCustomerEditValues: mocks.values, loadCustomerPlaceLevels: mocks.levels, saveCustomerEdits: mocks.save, undoCustomerSave: mocks.undo,
  loadCustomerSourcesSummary: () => Promise.resolve([]), loadCustomerMerges: () => Promise.resolve([]), loadCustomerEditHistory: () => Promise.resolve({ version: 1, items: [] }),
}));

import { resetCrmSessionState } from "@/features/customers/crmSessionReset";
import { fieldChanges, finalText, nameChanges, type ValueLine } from "./clientEditModel";
import { Client360 } from "./Client360";

const here = (file: string) => readFileSync(resolve(import.meta.dirname, file), "utf8");
/** Both as the server returned them for the same synthetic client (0648, 0649). */
const profile = JSON.parse(here("clientProfile.fixture.json")) as CustomerProfileRead;
const serverForm = JSON.parse(here("clientEditForm.fixture.json")) as CustomerEditForm;
const CODE = serverForm.client_code;
type Loose = { overview: Record<string, any>; record: Record<string, any> };

const answer = (key: string, label: string, value: string, source_label: string, observed_at: string, is_current = false) => ({ field_key: key, label, value, source: "runo", source_label, observed_at, is_current, needs_review: false, has_column: true });
/** The client of the owner's examples. */
function client(change: (page: Loose, form: Record<string, any>) => void = () => undefined) {
  const page = structuredClone(profile) as unknown as Loose; const form = structuredClone(serverForm) as unknown as Record<string, any>;
  page.record.decisions = { version: 7, final: [], hidden: [] }; form.version = 7;
  page.record.answers = [...page.record.answers.filter((item: any) => !["occupation", "city", "feedback", "testimonial", "pincode"].includes(item.field_key)),
    answer("occupation", "Occupation", "CA", "Walk-in form", "2025-03-12T00:00:00Z", true), answer("occupation", "Occupation", "CFA", "Master sheet", "2023-01-01T00:00:00Z"), answer("occupation", "Occupation", "B.Com pass", "Exhibition sheet", "2022-01-01T00:00:00Z"),
    answer("city", "City", "Mumbai", "Walk-in form", "2025-03-12T00:00:00Z", true), answer("city", "City", "Thane", "Master sheet", "2023-01-01T00:00:00Z"),
    answer("feedback", "Feedback", "Lovely", "Walk-in form", "2025-03-12T00:00:00Z", true)];
  page.record.standards = { ...page.record.standards, city: { value: "Mumbai", code: "place:mumbai", status: "standardized", readings: [] },
    occupation: { value: ["Chartered Accountant"], code: "occupation:chartered-accountant", status: "standardized", readings: [{ raw: "CA", value: "Chartered Accountant", source: "Walk-in form", observed_at: "2025-03-12T00:00:00Z", status: "standardized", method: "alias" }] } };
  page.record.names = ["Asha Verma", "Ashaa V", "Mrs Verma"].map((name) => ({ name, source: "runo", last_seen_at: "2026-01-01T00:00:00Z", first_seen_at: "2026-01-01T00:00:00Z" }));
  page.record.client.primary_name = form.name = page.overview.client.name = "Mrs Verma";
  const set = (key: string, value: string | null, code: string | null = null) => Object.assign(form.fields.find((field: any) => field.key === key), { value, code });
  set("occupation", "Chartered Accountant", "occupation:chartered-accountant"); set("city", "Mumbai", "place:mumbai"); set("feedback", "Lovely"); set("testimonial", null); set("pincode", null);
  change(page, form);
  mocks.read.mockResolvedValue(page); mocks.form.mockResolvedValue(form);
}
const allow = (...keys: string[]) => { mocks.access = { permissions: Object.fromEntries(keys.map((key) => [key, true])) }; };
const open = async () => { window.history.replaceState(null, "", `/crm/clients/${CODE}`); const view = render(<Client360 clientCode={CODE} navigate={vi.fn()} />); await screen.findByRole("heading", { level: 1 }); return view; };
const startEditing = async () => { fireEvent.click(screen.getByRole("button", { name: "Edit" })); await screen.findByRole("button", { name: "Edit Name" }); };
const panel = async (name: string) => { fireEvent.click(screen.getAllByRole("button", { name: `Edit ${name}` })[0]!); return within(await screen.findByRole("dialog", { name })); };
const sent = () => mocks.save.mock.calls.at(-1)!;

beforeEach(() => {
  resetCrmSessionState(); mocks.wide = true; allow("crm.view", "customers.edit", "customers.edit_identity", "customers.edit_relationships"); client();
  mocks.save.mockImplementation(async (_code: string, version: number) => ({ version: version + 1, saved: 1 })); mocks.undo.mockImplementation(async (_code: string, _saved: number, version: number) => ({ version: version + 1 }));
  mocks.values.mockResolvedValue([]); mocks.levels.mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("editing a client in place", () => {
  it("offers every field a person can correct, and says of every other why not", async () => {
    mocks.read.mockResolvedValue(profile); mocks.form.mockResolvedValue(serverForm);
    const catalogue = readFileSync(resolve(import.meta.dirname, "../../../../../supabase/tests/0649_client_values_removed_and_final.test.sql"), "utf8").split("$fields$")[1]!.trim().split(/\s+/);
    expect(catalogue.filter((key) => !serverForm.fields.some((field) => field.key === key))).toEqual([]);
    const { container } = await open();
    fireEvent.click(screen.getByRole("button", { name: /^Show all \d+ empty fields$/ }));
    await startEditing();
    const opened = new Set<string>();
    for (const spot of [...container.querySelectorAll<HTMLElement>('button[aria-haspopup="dialog"][aria-label^="Edit "], button[aria-label^="About "]')]) {
      fireEvent.click(spot);
      const dialog = await screen.findByRole("dialog");
      if (spot.getAttribute("aria-label")!.startsWith("About ")) expect(dialog.textContent!.length).toBeGreaterThan(30);
      else for (const input of dialog.querySelectorAll('[aria-label^="New "]')) opened.add(input.getAttribute("aria-label")!.slice(4));
      fireEvent.keyDown(dialog, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    expect(serverForm.fields.filter((field) => !opened.has(field.label)).map((field) => field.key)).toEqual([]);
    // Nothing in the details is left without an answer.
    const details = [...document.querySelectorAll("section:has(> h3) > dl > div")];
    expect(details.length).toBeGreaterThan(20);
    expect(details.filter((item) => !item.querySelector('button[aria-label^="Edit "], button[aria-label^="About "]')).map((item) => item.textContent)).toEqual([]);
  }, 30_000);

  it("corrects a name in three presses: the pencil, the right name, confirm", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Correct the name" }));
    const names = within(await screen.findByRole("dialog", { name: "Name" }));
    fireEvent.click(names.getByRole("radio", { name: /^Asha Verma/ }));
    expect(names.getByText("Keeps Asha Verma. Removes Mrs Verma and Ashaa V.")).toBeTruthy();
    fireEvent.click(names.getByRole("button", { name: "Confirm as final and remove the others" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(sent().slice(0, 3)).toEqual([CODE, 7, [{ type: "name", value: "Asha Verma" }, { type: "final_name" }]]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("region", { name: "Editing" }).textContent).toContain("Name saved");
    expect(mocks.read).toHaveBeenCalledTimes(2);
  });

  it("makes a relative's name a family member instead of losing it", async () => {
    await open(); await startEditing();
    const names = await panel("Name");
    fireEvent.click(names.getAllByRole("button", { name: "This is a family member" })[0]!);
    expect(names.getByText("Becomes a family member, with their own page")).toBeTruthy();
    fireEvent.click(names.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "name_family", value: "Asha Verma" }]));
  });

  it("removes one of several values and keeps the others", async () => {
    await open(); await startEditing();
    const field = await panel("Occupation");
    // "CA" is shown as what the list calls it, with how it was written.
    expect(field.getByRole("radio", { name: /Chartered Accountant.*Walk-in form.*“CA”/ })).toHaveProperty("checked", true);
    fireEvent.click(field.getByRole("button", { name: "Remove B.Com pass" }));
    expect(field.getByText("B.Com pass").className).toContain("line-through");
    fireEvent.click(field.getByRole("button", { name: "Undo removing B.Com pass" }));
    fireEvent.click(field.getByRole("button", { name: "Remove B.Com pass" }));
    fireEvent.click(field.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "remove_value", key: "occupation", values: ["B.Com pass"] }, { type: "field", key: "occupation", values: [{ value: "Chartered Accountant" }, { value: "CFA" }] }]));
  });

  it("confirms one of several and says first what goes", async () => {
    await open(); await startEditing();
    const field = await panel("Occupation");
    fireEvent.click(field.getByRole("radio", { name: /^CFA/ }));
    expect(field.getByText("Keeps CFA. Removes Chartered Accountant and B.Com pass.")).toBeTruthy();
    fireEvent.click(field.getByRole("button", { name: /Confirm as final/ }));
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "field", key: "occupation", values: [{ value: "CFA" }] }, { type: "final", key: "occupation" }]));
  });

  it("saves a place with what it lies in, and never leaves a dead end when the list does not have it", async () => {
    mocks.values.mockResolvedValue([{ code: "place:mumbai-dharavi", label: "Dharavi", parent: "Mumbai", kind: "locality" }]);
    mocks.levels.mockResolvedValue({ locality: { code: "place:mumbai-dharavi", label: "Dharavi" }, city: { code: "place:mumbai", label: "Mumbai" }, state: { code: "place:maharashtra", label: "Maharashtra" } });
    await open(); await startEditing();
    let field = await panel("City");
    fireEvent.change(field.getByRole("combobox", { name: "New City" }), { target: { value: "dhar" } });
    fireEvent.click(await field.findByRole("button", { name: "Dharavi Mumbai" }));
    expect(await field.findByText("Area: Dharavi · City: Mumbai · State: Maharashtra")).toBeTruthy();
    fireEvent.click(field.getByRole("button", { name: /Confirm as final/ }));
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "place", code: "place:mumbai-dharavi" }, { type: "final", key: "city" }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    mocks.values.mockResolvedValue([]);
    field = await panel("City");
    fireEvent.change(field.getByRole("combobox", { name: "New City" }), { target: { value: "Dharavi West" } });
    fireEvent.click(await field.findByRole("button", { name: "Use “Dharavi West” as written" }));
    expect(field.getByText(/kept as written for this client and goes to Clean up data/)).toBeTruthy();
    fireEvent.click(field.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "field", key: "city", value: "Dharavi West", written: true }]));
  });

  it("offers the place of a PIN code", async () => {
    client((page) => { page.record.client.city = null; });
    mocks.levels.mockResolvedValue({ city: { code: "place:mumbai", label: "Mumbai" }, state: { code: "place:maharashtra", label: "Maharashtra" } });
    await open(); fireEvent.click(screen.getByRole("button", { name: /^Show all/ })); await startEditing();
    const field = await panel("Pincode");
    fireEvent.change(field.getByRole("textbox", { name: /^New / }), { target: { value: "400017" } });
    expect(await field.findByRole("checkbox", { name: "Also City: Mumbai · State: Maharashtra", checked: true })).toBeTruthy();
    fireEvent.click(field.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "place", code: "place:mumbai" }, { type: "field", key: "pincode", value: "400017" }]));
  });

  it("goes straight to typing for one value: Enter saves, Escape cancels, and the focus returns to the field", async () => {
    await open(); await startEditing();
    const spot = screen.getByRole("button", { name: "Edit Feedback" });
    fireEvent.click(spot);
    let box = await screen.findByRole("textbox", { name: "New Feedback" });
    expect(document.activeElement).toBe(box); expect((box as HTMLTextAreaElement).value).toBe("Lovely");
    fireEvent.change(box, { target: { value: "Something else" } });
    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(spot));
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(spot);
    box = await screen.findByRole("textbox", { name: "New Feedback" });
    fireEvent.change(box, { target: { value: "Very lovely" } });
    fireEvent.submit(box.closest("form")!);
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "field", key: "feedback", value: "Very lovely" }]));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit Feedback" })));
    // Escape with no panel open leaves editing.
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Editing" })).toBeNull();
  });

  it("undoes the last save, one after the other", async () => {
    await open(); await startEditing();
    for (const value of ["One", "Two"]) {
      const field = await panel("Feedback");
      fireEvent.change(field.getByRole("textbox", { name: "New Feedback" }), { target: { value } });
      fireEvent.click(field.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    const bar = within(screen.getByRole("region", { name: "Editing" }));
    expect(bar.getByText(/2 changes saved/)).toBeTruthy();
    const version = 9;
    mocks.form.mockImplementation(async () => ({ ...serverForm, version: mocks.undo.mock.calls.length + version }));
    fireEvent.click(bar.getByRole("button", { name: "Undo last" }));
    await waitFor(() => expect(bar.getByText(/Undone/)).toBeTruthy());
    fireEvent.click(await bar.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(mocks.undo).toHaveBeenCalledTimes(2));
    expect(mocks.undo.mock.calls.map((call) => call[1])).toEqual([mocks.save.mock.calls[1]![1] + 1, mocks.save.mock.calls[0]![1] + 1]);
  });

  it("keeps what was typed when someone else saved first, shows the difference and saves again", async () => {
    await open(); await startEditing();
    const field = await panel("Feedback");
    fireEvent.change(field.getByRole("textbox", { name: "New Feedback" }), { target: { value: "Mine" } });
    mocks.save.mockRejectedValueOnce({ code: "PT409", message: "Someone else saved changes to this customer." });
    client((page, form) => { form.version = 12; form.fields.find((item: any) => item.key === "feedback").value = "Theirs"; page.record.answers.find((item: any) => item.field_key === "feedback").value = "Theirs"; });
    fireEvent.click(field.getByRole("button", { name: "Save" }));
    expect(await field.findByText(/Someone else changed this client meanwhile/)).toBeTruthy();
    expect(field.getByText(/Now it says/).textContent).toBe("Now it says Theirs. Yours: Mine. Save again to use yours.");
    expect((field.getByRole("textbox", { name: "New Feedback" }) as HTMLTextAreaElement).value).toBe("Mine");
    fireEvent.click(field.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent().slice(1, 3)).toEqual([12, [{ type: "field", key: "feedback", value: "Mine" }]]));
  });

  it("corrects numbers: another main one, a wrong one removed, a new one added", async () => {
    await open(); await startEditing();
    const numbers = await panel("Numbers");
    const [main, other] = serverForm.phones;
    expect(numbers.getByText("Main number")).toBeTruthy();
    expect(numbers.queryByRole("button", { name: `Remove +91 ${main!.phone.slice(2, 7)} ${main!.phone.slice(7)}` })).toBeNull();
    fireEvent.click(numbers.getAllByRole("button", { name: /^Make .* the main number$/ })[0]!);
    fireEvent.click(numbers.getAllByRole("button", { name: /^Remove / })[0]!);
    fireEvent.change(numbers.getByRole("textbox", { name: "Add a number" }), { target: { value: "98200 64809" } });
    fireEvent.click(numbers.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "add_phone", phone: "98200 64809", kind: "secondary" }, { type: "primary_phone", phone: other!.phone }, { type: "remove_phone", phone: main!.phone }]));
  });

  it("marks a lead as a client, and back to what the billing data says", async () => {
    client((_page, form) => { form.segment = "lead"; form.segment_correction = "lead"; });
    await open(); await startEditing();
    const type = await panel("Customer type");
    fireEvent.click(type.getByRole("radio", { name: "As the billing data says" }));
    fireEvent.click(type.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "segment", value: null }]));
  });

  it("shows who confirmed a value, and takes a decision back", async () => {
    client((page) => { page.record.decisions = { version: 7, final: [{ id: "f1", kind: "field", field_key: "feedback", value: "Lovely", by: "Asha", at: "2026-12-26T06:00:00Z", reason: null }],
      hidden: [{ decision: "d1", kind: "field", field_key: "feedback", label: "Feedback", value: "Bad", source_label: "Runo", observed_at: "2025-01-01T00:00:00Z", how: "removed", by: "Asha", at: "2026-12-26T06:00:00Z", reason: null, arrived_later: true }] }; });
    await open();
    expect(screen.getByText("Confirmed by Asha, 26 Dec 2026")).toBeTruthy();
    await startEditing();
    const field = await panel("Feedback");
    fireEvent.click(field.getByRole("button", { name: "Bring back Bad" }));
    await waitFor(() => expect(sent()[2]).toEqual([{ type: "restore", decision: "d1" }]));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: /^Sources & history/ }));
    expect((await screen.findByText(/Came from a sheet later/)).textContent).toContain("Hidden by Asha on 26 Dec 2026");
  });

  it("is for those who may: fields without names, and nothing before the database is ready", async () => {
    allow("crm.view", "customers.edit"); client((_page, form) => { form.can_edit_identity = false; });
    const page = await open();
    expect(screen.queryByRole("button", { name: "Correct the name" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await screen.findByRole("button", { name: "Edit Feedback" });
    fireEvent.click(screen.getByRole("button", { name: "About Name" }));
    expect((await screen.findByRole("dialog")).textContent).toContain("Correcting names and numbers is not allowed for you.");
    page.unmount();
    client((data) => { delete data.record.decisions; });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("region", { name: "Editing" }).textContent).toContain("latest database update");
    expect(screen.queryByRole("button", { name: "Edit Feedback" })).toBeNull();
  });

  it("is a sheet above the keyboard on a phone", async () => {
    mocks.wide = false;
    const listeners = new Set<() => void>();
    const viewport = { height: 800, offsetTop: 0, addEventListener: (_: string, run: () => void) => listeners.add(run), removeEventListener: (_: string, run: () => void) => listeners.delete(run) };
    vi.stubGlobal("visualViewport", viewport); vi.stubGlobal("innerHeight", 800);
    await open(); await startEditing();
    await panel("Feedback");
    const sheet = screen.getByRole("dialog", { name: "Feedback" });
    expect(sheet.style.bottom).toBe("0px");
    viewport.height = 420; act(() => listeners.forEach((run) => run()));
    expect(sheet.style.bottom).toBe("380px");
    expect(Number.parseInt(sheet.style.maxHeight)).toBeLessThanOrEqual(420);
    vi.unstubAllGlobals();
  });
});

describe("what a save sends", () => {
  const line = (id: string, current = false): ValueLine => ({ id, label: id, send: id, raws: [id], notes: [], current });
  const none = new Set<string>();
  const single = { key: "gender", multi: false, choose: true, type: "text" as const };
  it("pins a cleaned value when a wrong one is removed, and keeps the rest of a plain field", () => {
    expect(fieldChanges(single, [line("Female", true), line("Male")], { id: "Female", typed: null, removed: new Set(["Male"]) }, false)).toEqual([{ type: "remove_value", key: "gender", values: ["Male"] }, { type: "field", key: "gender", value: "Female", written: true }]);
    expect(fieldChanges({ ...single, key: "email", choose: false }, [line("a", true), line("b")], { id: "a", typed: null, removed: new Set(["b"]) }, false)).toEqual([{ type: "remove_value", key: "email", values: ["b"] }]);
  });
  it("confirms what is shown without writing it again, and confirms nothing as empty", () => {
    expect(fieldChanges(single, [line("Female", true)], { id: "Female", typed: null, removed: none }, true)).toEqual([{ type: "final", key: "gender" }]);
    expect(fieldChanges(single, [line("Female", true)], { id: null, typed: null, removed: new Set(["Female"]) }, true)).toEqual([{ type: "remove_value", key: "gender", values: ["Female"] }, { type: "field", key: "gender", value: null }, { type: "final", key: "gender" }]);
  });
  it("puts names in the order the server needs", () => {
    expect(nameChanges([line("A", true), line("B"), line("C")], { id: "B", typed: null, removed: new Set(["C"]) }, new Set(["A"]), true)).toEqual([{ type: "name", value: "B" }, { type: "name_family", value: "A" }, { type: "remove_name", value: "C" }, { type: "final_name" }]);
    expect(finalText(null, ["X"])).toBe("Keeps this empty. Removes X.");
  });
});
