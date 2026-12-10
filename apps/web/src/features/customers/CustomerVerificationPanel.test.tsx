// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerVerification } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ verify: vi.fn(), withdraw: vi.fn() }));
vi.mock("./api", () => ({ verifyCustomer: mocks.verify, withdrawCustomerVerification: mocks.withdraw }));

import { CustomerVerificationPanel, VerificationBadge } from "./CustomerVerificationPanel";

const phones = [{ phone: "919820052701", kind: "primary" }, { phone: "919820052702", kind: "other" }];
const nothing: CustomerVerification = { status: null, verified_at: null, verified_phones: [], wrong_phones: [], can_verify: true, phones: [], evidence: [], evidence_total: 0 };
const verified: CustomerVerification = {
  status: "verified", verified_at: "2026-12-10T06:00:00Z", verified_phones: ["919820052701"], wrong_phones: [], can_verify: true,
  phones: [{ phone: "919820052701", outcome: "confirmed", method: "employee", at: "2026-12-10T06:00:00Z" }],
  evidence: [{ id: "v1", phone: "919820052701", outcome: "confirmed", fields: ["dob", "name", "phone"], method: "employee", source_label: null, by: "Asha", at: "2026-12-10T06:00:00Z",
    note: "Spoke to her", withdrawn_at: null, withdrawn_reason: null, can_withdraw: true }],
  evidence_total: 1,
};

beforeEach(() => { mocks.verify.mockResolvedValue(verified); mocks.withdraw.mockResolvedValue(nothing); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("says a customer nobody checked is not verified yet, never wrong", () => {
  render(<CustomerVerificationPanel clientId="c1" onChange={vi.fn()} phones={phones} value={nothing} />);
  expect(screen.getByText("Not verified yet")).toBeTruthy();
  expect(screen.getByText(/does not mean the details are wrong/)).toBeTruthy();
  expect(screen.getAllByText("Not checked")).toHaveLength(2);
  render(<VerificationBadge status={null} />);
});

it("records a check of the chosen number with what was confirmed", async () => {
  const onChange = vi.fn();
  render(<CustomerVerificationPanel clientId="c1" onChange={onChange} phones={phones} value={nothing} />);
  fireEvent.click(screen.getByRole("button", { name: "Record a check" }));
  const save = screen.getByRole("button", { name: "Save check" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/Right person/));
  fireEvent.click(screen.getByLabelText("Date of birth"));
  expect(screen.getByText("Recorded as confirmed: Date of birth, Name, Number.")).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: " Spoke to her " } });
  fireEvent.click(save);
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(verified));
  expect(mocks.verify).toHaveBeenCalledWith("c1", "919820052701", "confirmed", ["dob"], "Spoke to her");
});

it("shows why a customer is verified and lets the person withdraw their check", async () => {
  const onChange = vi.fn();
  render(<CustomerVerificationPanel clientId="c1" onChange={onChange} phones={phones} value={verified} />);
  expect(screen.getAllByText("Verified").length).toBeGreaterThan(0);
  expect(screen.getByText(/Checked by Asha · Confirmed: Date of birth, Name, Number/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
  fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(nothing));
  expect(mocks.withdraw).toHaveBeenCalledWith("v1", null);
});

it("offers no check to someone without the permission", () => {
  render(<CustomerVerificationPanel clientId="c1" onChange={vi.fn()} phones={phones} value={{ ...nothing, can_verify: false }} />);
  expect(screen.queryByRole("button", { name: "Record a check" })).toBeNull();
});
