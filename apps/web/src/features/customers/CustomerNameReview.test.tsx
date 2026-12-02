// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ load: vi.fn(), decide: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerNameReview: mocks.load, decideCustomerName: mocks.decide }));

import { CustomerNameReview } from "./CustomerNameReview";

// Synthetic names only.
const review = {
  reasons: { two_people: 1, address_or_shop: 1 }, tidied: 420,
  items: [
    { id: "n1", client_code: "MKC-1", name: "Zzq & Rina Patel", reason: "two_people", suggestion: null, source: "walkin", other_names: ["Zzq Patel"] },
    { id: "n2", client_code: "MKC-2", name: "Zzq Shah Andheri 12/03/2024", reason: "address_or_shop", suggestion: "Zzq Shah Andheri", source: "walkin", other_names: [] },
  ],
};
beforeEach(() => { mocks.load.mockResolvedValue(review); mocks.decide.mockResolvedValue({ client_code: "MKC-1", name: "x" }); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("lists names to check with why, and keeps one as written", async () => {
  render(<CustomerNameReview />);
  expect(await screen.findByText(/420 names already fixed by rules/)).toBeTruthy();
  expect(screen.getByText("Two people?", { selector: "span" })).toBeTruthy();
  expect(screen.getByText(/also written: Zzq Patel/)).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: "Keep as written" })[0]!);
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith("n1", null));
});

it("uses the suggestion or a written name", async () => {
  const opened = vi.fn();
  render(<CustomerNameReview onOpenClient={opened} />);
  fireEvent.click(await screen.findByRole("button", { name: 'Use "Zzq Shah Andheri"' }));
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith("n2", "Zzq Shah Andheri"));
  fireEvent.click(screen.getAllByRole("button", { name: /Edit/ })[0]!);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Zzq Patel" } });
  fireEvent.click(screen.getByRole("button", { name: "Save name" }));
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith("n1", "Zzq Patel"));
  fireEvent.click(screen.getByRole("button", { name: "MKC-1" }));
  expect(opened).toHaveBeenCalledWith("MKC-1");
});

it("filters by reason", async () => {
  render(<CustomerNameReview />);
  fireEvent.click(await screen.findByRole("button", { name: "Address or shop in the name (1)" }));
  await waitFor(() => expect(mocks.load).toHaveBeenLastCalledWith("address_or_shop"));
});
