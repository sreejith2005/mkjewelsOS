// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CustomerFormCheck, CustomerVerifyCandidate } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("@jewelos/data/customers/api", () => ({ lookupCustomerForVerify: mocks.lookup }));

import { CustomerVerifyInForm } from "./CustomerVerifyInForm";

const asha: CustomerVerifyCandidate = { client_id: "c1", client_code: "MKC-100001", name: "Asha Mehta", phone: "919820052801", franchise: "Mumbai", other_names: ["Asha M"], status: null, phone_outcome: null };
const ahd: CustomerVerifyCandidate = { ...asha, client_id: "c2", client_code: "MKC-200001", name: "Asha Patel", franchise: "Ahmedabad" };

function Harness({ onCheck, phone = "9820052801" }: { onCheck: (check: CustomerFormCheck | null) => void; phone?: string }) {
  const [value, setValue] = useState<CustomerFormCheck | null>(null);
  return <CustomerVerifyInForm onChange={(next) => { setValue(next); onCheck(next); }} phone={phone} value={value} />;
}
const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0] as CustomerFormCheck | null | undefined;

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

it("starts small: the customer and two buttons, nothing chosen and nothing recorded", async () => {
  mocks.lookup.mockResolvedValue([asha]);
  const onCheck = vi.fn();
  render(<Harness onCheck={onCheck} />);
  expect(await screen.findByText("Asha Mehta")).toBeTruthy();
  expect(screen.getByText("Verify customer (optional)")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Verified" }).getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByRole("button", { name: "Not verified" }).getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText("Wrong number")).toBeNull();
  expect(onCheck).not.toHaveBeenCalled();
});

it("Verified confirms name and number; extra details only when ticked", async () => {
  mocks.lookup.mockResolvedValue([asha]);
  const onCheck = vi.fn();
  render(<Harness onCheck={onCheck} />);
  fireEvent.click(await screen.findByRole("button", { name: "Verified" }));
  expect(last(onCheck)).toEqual({ clientId: "c1", phone: "919820052801", outcome: "confirmed", fields: [], note: "" });
  expect(screen.getByRole("button", { name: "Verified" }).getAttribute("aria-describedby")).toBeTruthy();
  fireEvent.click(screen.getByText(/Other details confirmed/));
  fireEvent.click(screen.getByLabelText("Date of birth"));
  expect(last(onCheck)).toEqual(expect.objectContaining({ outcome: "confirmed", fields: ["dob"] }));
});

it("Number only records the number without the name", async () => {
  mocks.lookup.mockResolvedValue([asha]);
  const onCheck = vi.fn();
  render(<Harness onCheck={onCheck} />);
  fireEvent.click(await screen.findByRole("button", { name: "Verified" }));
  fireEvent.click(screen.getByLabelText("Number only"));
  expect(last(onCheck)).toEqual(expect.objectContaining({ outcome: "partial", fields: [] }));
});

it("Not verified records nothing until a reason is chosen, and never assumes a wrong number", async () => {
  mocks.lookup.mockResolvedValue([asha]);
  const onCheck = vi.fn();
  render(<Harness onCheck={onCheck} />);
  fireEvent.click(await screen.findByRole("button", { name: "Not verified" }));
  expect(last(onCheck)).toBeNull();
  expect((screen.getByLabelText("Could not confirm") as HTMLInputElement).checked).toBe(false);
  expect((screen.getByLabelText("Wrong number") as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByLabelText("Could not confirm"));
  expect(last(onCheck)).toEqual(expect.objectContaining({ outcome: "needs_check", fields: [] }));
  fireEvent.click(screen.getByLabelText("Wrong number"));
  expect(last(onCheck)).toEqual(expect.objectContaining({ outcome: "wrong_number" }));
});

it("switching from Verified to Not verified drops the ticked details; Clear goes back to nothing", async () => {
  mocks.lookup.mockResolvedValue([asha]);
  const onCheck = vi.fn();
  render(<Harness onCheck={onCheck} />);
  fireEvent.click(await screen.findByRole("button", { name: "Verified" }));
  fireEvent.click(screen.getByText(/Other details confirmed/));
  fireEvent.click(screen.getByLabelText("Email"));
  fireEvent.click(screen.getByRole("button", { name: "Not verified" }));
  fireEvent.click(screen.getByLabelText("Could not confirm"));
  expect(last(onCheck)).toEqual(expect.objectContaining({ outcome: "needs_check", fields: [] }));
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(last(onCheck)).toBeNull();
  expect(screen.queryByLabelText("Could not confirm")).toBeNull();
});

it("keeps the note behind Add note", async () => {
  mocks.lookup.mockResolvedValue([asha]);
  const onCheck = vi.fn();
  render(<Harness onCheck={onCheck} />);
  fireEvent.click(await screen.findByRole("button", { name: "Verified" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Note for the check (optional)" }), { target: { value: "Spoke to her" } });
  expect(last(onCheck)).toEqual(expect.objectContaining({ note: "Spoke to her" }));
});

it("choosing one of two customers is not a check", async () => {
  mocks.lookup.mockResolvedValue([asha, ahd]);
  const onCheck = vi.fn();
  render(<Harness onCheck={onCheck} />);
  expect(await screen.findByText("Asha Patel")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Verified" })).toBeNull();
  fireEvent.click(screen.getByLabelText(/Asha Patel/));
  expect(onCheck.mock.calls.every(([check]) => check === null)).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Verified" }));
  expect(last(onCheck)).toEqual(expect.objectContaining({ clientId: "c2", outcome: "confirmed" }));
  // Changing the customer clears the choice made for the other one.
  fireEvent.click(screen.getByLabelText(/Asha Mehta/));
  expect(last(onCheck)).toBeNull();
  expect(screen.getByRole("button", { name: "Verified" }).getAttribute("aria-pressed")).toBe("false");
});

it("a new number clears the check, and a late answer for the old number is never shown", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let release: (list: CustomerVerifyCandidate[]) => void = () => undefined;
  mocks.lookup.mockResolvedValueOnce([asha]).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const onCheck = vi.fn();
  const { rerender } = render(<Harness onCheck={onCheck} phone="9820052801" />);
  fireEvent.click(await screen.findByRole("button", { name: "Verified" }));
  expect(last(onCheck)).toEqual(expect.objectContaining({ clientId: "c1" }));
  rerender(<Harness onCheck={onCheck} phone="9820052899" />);
  await waitFor(() => expect(last(onCheck)).toBeNull());
  expect(screen.queryByText("Asha Mehta")).toBeNull();
  await act(async () => { vi.advanceTimersByTime(500); });
  await act(async () => { release([{ ...ahd, phone: "919820052899" }]); });
  expect(await screen.findByText("Asha Patel")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Verified" }).getAttribute("aria-pressed")).toBe("false");
});

it("shows nothing for a number no customer holds, or when the lookup fails", async () => {
  mocks.lookup.mockResolvedValue([]);
  const { container } = render(<Harness onCheck={vi.fn()} />);
  await waitFor(() => expect(mocks.lookup).toHaveBeenCalled());
  expect(container.textContent).toBe("");
  cleanup();
  mocks.lookup.mockRejectedValue(new Error("offline"));
  const second = render(<Harness onCheck={vi.fn()} />);
  await waitFor(() => expect(mocks.lookup).toHaveBeenCalledTimes(2));
  expect(second.container.textContent).toBe("");
});

it("two phone questions keep separate choices", async () => {
  mocks.lookup.mockResolvedValue([asha]);
  render(<><Harness onCheck={vi.fn()} /><Harness onCheck={vi.fn()} /></>);
  await waitFor(() => expect(screen.getAllByRole("button", { name: "Verified" })).toHaveLength(2));
  fireEvent.click(screen.getAllByRole("button", { name: "Not verified" })[0]!);
  fireEvent.click(screen.getAllByLabelText("Could not confirm")[0]!);
  expect(screen.getAllByRole("button", { name: "Not verified" })[1]!.getAttribute("aria-pressed")).toBe("false");
});
