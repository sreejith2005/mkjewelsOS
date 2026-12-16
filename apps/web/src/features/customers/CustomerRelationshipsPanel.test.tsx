// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerRelationships } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ load: vi.fn(), family: vi.fn(), referrer: vi.fn(), undo: vi.fn(), find: vi.fn(), links: vi.fn(), linkUpdate: vi.fn() }));
vi.mock("./api", () => ({
  loadCustomerRelationships: mocks.load, changeCustomerFamily: mocks.family, setCustomerReferrer: mocks.referrer,
  loadCustomerFamilyLinks: mocks.links, updateCustomerFamilyLink: mocks.linkUpdate,
  undoCustomerRelationshipEdit: mocks.undo, loadCustomerMergeCandidates: mocks.find,
}));

import { CustomerRelationshipsPanel } from "./CustomerRelationshipsPanel";

const data: CustomerRelationships = {
  client_code: "MKC-100001", household_code: "MKF-500001", can_edit: true,
  members: [
    { client_code: "MKC-100001", name: "Anita Shah", self: true, main: true, phone: "919820054701", segment: "lead", status: "self", evidence: [] },
    { client_code: "MKC-100002", name: "Bina Shah", self: false, main: false, phone: "919820054702", segment: "lead", status: "imported",
      evidence: [{ type: "family_id", what: "Same Family ID on a sheet", code: "FAM-1", source: "Walk-in" }] },
    { client_code: "MKC-100003", name: "Raj Shah", self: false, main: false, phone: null, segment: "lead", status: "imported", evidence: [] },
  ],
  counts: { total: 3, others: 2, confirmed: 0, imported: 2, possible: 1, archived_hidden: 0 },
  possible: [{ client_code: "MKC-100004", name: "Sunil Mehta", household_code: "MKF-500009", family_size: 2,
    why: [{ type: "sheet", what: "Their number is in a family column of this customer's sheet row", source: "Runo calling", row: 12, column: "Spouse Phone" }] }],
  family_ids: [{ code: "FAM-1", customers: 4, in_this_family: 2, in_other_families: 2, merged_or_archived: 0 }],
  referred_by: [{ client_code: "MKC-100009", name: "Rohan Rao", current: true, evidence: [{ type: "sheet", source: "Runo calling", row: 12, column: "Referrer Number" }] }],
  referred: [{ client_code: null, name: "Esha", evidence: [{ type: "form", what: "Referral form in the app", by: "Priya" }] }],
  history: [{ id: "e1", kind: "family_confirm", at: "2026-12-12T10:00:00Z", reason: null, change: "c1", other_code: "MKC-100001", member_code: "MKC-100002", by: "Owner", undone_at: null, can_undo: true }],
};

beforeEach(() => { mocks.links.mockResolvedValue({ can_edit: false, links: [] }); mocks.linkUpdate.mockResolvedValue(undefined); mocks.load.mockResolvedValue(data); mocks.family.mockResolvedValue({ change: "x" }); mocks.referrer.mockResolvedValue({ change: "y" }); mocks.undo.mockResolvedValue({ reversed: true }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows the family with how each member is linked, possible members, the Family ID note and referrals", async () => {
  render(<CustomerRelationshipsPanel clientCode="MKC-100001" onChanged={vi.fn()} onOpenClient={vi.fn()} refresh={0} />);
  expect(await screen.findByText(/3 in the family \(2 others\): 0 confirmed by a person, 2 imported from sheets; 1 possible/)).toBeTruthy();
  expect(screen.getByText(/Same Family ID on a sheet: FAM-1 \(Walk-in\)/)).toBeTruthy();
  expect(screen.getByText("Original source evidence is not available.")).toBeTruthy();
  expect(screen.getByText(/Searching FAM-1 finds 4 customers: 2 in this family, 2 in another family/)).toBeTruthy();
  expect(screen.getByText(/Runo calling, row 12, column "Referrer Number"/)).toBeTruthy();
  expect(screen.getByText("not linked to a customer")).toBeTruthy();
});

it("confirms a member, takes one out with a reason, sets the referrer and undoes a change", async () => {
  const onChanged = vi.fn();
  mocks.find.mockResolvedValue([{ client_code: "MKC-100010", name: "Kiran Rao", phone: null, city: null, segment: null, household_code: null, same_family: false, data_problems: null, first_seen_at: null }]);
  render(<CustomerRelationshipsPanel clientCode="MKC-100001" onChanged={onChanged} onOpenClient={vi.fn()} refresh={0} />);
  fireEvent.click((await screen.findAllByRole("button", { name: "Confirm in family" }))[0] as HTMLElement);
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(mocks.family).toHaveBeenCalledWith("MKC-100001", "confirm", "MKC-100002", null));

  fireEvent.click((await screen.findAllByRole("button", { name: "Take out of the family" }))[1] as HTMLElement);
  fireEvent.change(screen.getByLabelText("Why (optional)"), { target: { value: "Not related" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(mocks.family).toHaveBeenCalledWith("MKC-100001", "remove", "MKC-100003", "Not related"));

  fireEvent.click(await screen.findByRole("button", { name: "Change referrer" }));
  fireEvent.change(screen.getByLabelText("Find the referrer"), { target: { value: "Kiran" } });
  fireEvent.click(await screen.findByRole("button", { name: /Kiran Rao/ }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(mocks.referrer).toHaveBeenCalledWith("MKC-100001", "MKC-100010", null));

  fireEvent.click(await screen.findByText("Family and referral changes"));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledWith("e1"));
  expect(onChanged).toHaveBeenCalledTimes(4);
});

it("shows the relations decided in Review duplicates and lets an allowed person set one (migration 0571)", async () => {
  mocks.links.mockResolvedValue({ can_edit: true, links: [
    { id: "l1", relation: "wife", sure: false, of_this: true, other_code: null, other_name: "Seema Mehta", on_this_number: true, made_by: "Neha", made_at: "2026-12-16T06:00:00Z", edited_at: null },
    { id: "l2", relation: "unknown", sure: null, of_this: true, other_code: "MKC-100099", other_name: "Kiran Rao", on_this_number: false, made_by: "Neha", made_at: "2026-12-16T06:00:00Z", edited_at: null },
  ] });
  render(<CustomerRelationshipsPanel clientCode="MKC-100001" onChanged={() => undefined} onOpenClient={() => undefined} refresh={0} />);
  const section = within((await screen.findByText(/Relations decided in Review duplicates/)).closest("section")!);
  expect(section.getByText("Wife")).toBeTruthy();
  expect(section.getByText("Not sure")).toBeTruthy();
  expect(section.getByText("On this customer's number")).toBeTruthy();
  fireEvent.click(section.getByRole("button", { name: "Set relation" }));
  fireEvent.click(section.getByRole("radio", { name: "Brother" }));
  fireEvent.click(section.getByRole("button", { name: "Save relation" }));
  await waitFor(() => expect(mocks.linkUpdate).toHaveBeenCalledWith("l2", { relation: "brother", sure: true }));
});
