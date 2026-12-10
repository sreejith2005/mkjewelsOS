// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CustomerFormCheck, CustomerVerifyCandidate } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("@jewelos/data/customers/api", () => ({ lookupCustomerForVerify: mocks.lookup }));

import { CustomerVerifyInForm } from "./CustomerVerifyInForm";

const asha: CustomerVerifyCandidate = { client_id: "c1", client_code: "MKC-100001", name: "Asha Mehta", phone: "919820052801", franchise: "Mumbai", other_names: ["Asha M"], status: null, phone_outcome: null };
const ahd: CustomerVerifyCandidate = { ...asha, client_id: "c2", client_code: "MKC-200001", name: "Asha Patel", franchise: "Ahmedabad" };

function Harness({ onCheck }: { onCheck: (check: CustomerFormCheck | null) => void }) {
  const [value, setValue] = useState<CustomerFormCheck | null>(null);
  return <CustomerVerifyInForm onChange={(next) => { setValue(next); onCheck(next); }} phone="9820052801" value={value} />;
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("names the customer who holds the number and records nothing until a result is chosen", async () => {
  mocks.lookup.mockResolvedValue([asha]);
  const onCheck = vi.fn();
  render(<Harness onCheck={onCheck} />);
  expect(await screen.findByText("Asha Mehta")).toBeTruthy();
  expect(screen.getByText(/Also written as Asha M/)).toBeTruthy();
  expect((screen.getByLabelText("Not now") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByLabelText("Right person"));
  fireEvent.click(screen.getByLabelText("Date of birth confirmed"));
  await waitFor(() => expect(onCheck).toHaveBeenLastCalledWith({ clientId: "c1", phone: "919820052801", outcome: "confirmed", fields: ["dob"], note: "" }));
});

it("asks which customer when the number is known in two franchises", async () => {
  mocks.lookup.mockResolvedValue([asha, ahd]);
  const onCheck = vi.fn();
  render(<Harness onCheck={onCheck} />);
  expect(await screen.findByText(/belongs to 2 customers/)).toBeTruthy();
  expect(screen.queryByLabelText("Right person")).toBeNull();
  fireEvent.click(screen.getByLabelText(/Asha Patel/));
  await waitFor(() => expect(onCheck).toHaveBeenLastCalledWith(expect.objectContaining({ clientId: "c2" })));
});

it("shows nothing for a number no customer holds", async () => {
  mocks.lookup.mockResolvedValue([]);
  const { container } = render(<Harness onCheck={vi.fn()} />);
  await waitFor(() => expect(mocks.lookup).toHaveBeenCalled());
  expect(container.textContent).toBe("");
});
