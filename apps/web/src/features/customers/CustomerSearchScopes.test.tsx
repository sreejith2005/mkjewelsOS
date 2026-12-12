// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CustomerSearchSuggest } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ suggest: vi.fn(), why: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerSearchSuggest: mocks.suggest, loadCustomerSearchWhy: mocks.why }));

import { CustomerSearchScopes, CustomerSearchWhyLine } from "./CustomerSearchScopes";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const suggest: CustomerSearchSuggest = {
  q: "zedtown", lookup: false, total: 2230, possible: 41,
  by_scope: { current: 1200, earlier: 1100, event: 360, remark: 61, sheet: 0, related_only: 20 },
  values: [{ code: "place:zedtown", label: "Zedtown", domain: "place", kind: "city" }],
  index: { total: 1000, left: 0, done_at: "2026-12-12T08:00:00Z", words_at: null },
};

it("shows where typed words were found, with exact counts, and changes the scope", async () => {
  mocks.suggest.mockResolvedValue(suggest);
  const onChange = vi.fn();
  render(<CustomerSearchScopes franchise="all" onChange={onChange} possible={false} query="zedtown" scope="" />);
  expect(await screen.findByRole("button", { name: /Everywhere\s*2,230/ })).toBeTruthy();
  expect(screen.getByText(/Zedtown \(place\)/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Recorded earlier/ }));
  expect(onChange).toHaveBeenCalledWith({ searchScope: "earlier" });
  // No sheet-row matches: that choice is not offered.
  expect((screen.getByRole("button", { name: /Sheet rows/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/Include close spellings \(\+41\)/));
  expect(onChange).toHaveBeenCalledWith({ searchPossible: true });
});

it("stays out of the way for codes and phone numbers", async () => {
  render(<CustomerSearchScopes franchise="all" onChange={vi.fn()} possible={false} query="MKC-100001" scope="" />);
  await waitFor(() => expect(mocks.suggest).not.toHaveBeenCalled());
  expect(screen.queryByTestId("search-scopes")).toBeNull();
});

it("says while the index is still being built", async () => {
  mocks.suggest.mockResolvedValue({ ...suggest, index: { total: 1000, left: 400, done_at: null, words_at: null } });
  render(<CustomerSearchScopes franchise="all" onChange={vi.fn()} possible={false} query="zedtown" scope="" />);
  expect(await screen.findByText(/still being built \(600 of 1,000 customers\)/)).toBeTruthy();
});

it("explains why a customer matched", () => {
  render(<CustomerSearchWhyLine why={{ level: "confirmed", lines: [
    { scope: "earlier", field: "City", value: "ZEDTOWN", source: "Walk-in", at: null },
    { scope: "event", field: "Call or visit", value: "exhibition | ZEDTOWN EXHIBITION", source: "Exhibition walk-ins", at: null },
  ] }} />);
  expect(screen.getByText("Matched: Earlier city: ZEDTOWN (Walk-in) · +1 more")).toBeTruthy();
});
