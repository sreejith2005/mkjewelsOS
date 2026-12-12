// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CustomerDataCounts, CustomerDataSuggest, CustomerDataTerm } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ suggest: vi.fn(), words: vi.fn(), counts: vi.fn(), why: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerDataSuggest: mocks.suggest, loadCustomerDataWords: mocks.words, loadCustomerDataCounts: mocks.counts, loadCustomerDataWhy: mocks.why }));

import { CustomerDataSearchBox, CustomerDataSearchSummary, CustomerSearchWhyLine } from "./CustomerDataSearch";

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

const suggest: CustomerDataSuggest = {
  text: "ul",
  words: [{ word: "ulhasnagar", how: "starts", customers: 1903 }, { word: "ulwe", how: "starts", customers: 50 }],
  values: [{ code: "place:ulhasnagar", label: "Ulhasnagar", domain: "place", kind: "city" }],
  index: { total: 1000, left: 0, done_at: "2026-12-12T08:00:00Z", words_at: null },
};
const counts: CustomerDataCounts = {
  total: 2650, by_scope: { current: 1400, earlier: 1100, event: 360, remark: 61, sheet: 0 }, by_level: { confirmed: 2300, related: 200, similar: 150 }, data_problems: 40,
};

it("starts from two letters and offers everything like the text, values and words", async () => {
  mocks.suggest.mockResolvedValue(suggest);
  const onChange = vi.fn();
  render(<CustomerDataSearchBox onChange={onChange} terms={[]} />);
  fireEvent.change(screen.getByLabelText("Search all data"), { target: { value: "ul" } });
  expect(await screen.findByText('Everything like "ul"')).toBeTruthy();
  expect(await screen.findByText("Ulhasnagar")).toBeTruthy();
  expect(screen.getByText("ulwe")).toBeTruthy();
  fireEvent.keyDown(screen.getByLabelText("Search all data"), { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith([{ mode: "like", q: "ul" }]);
});

it("adds a chosen value as its own term", async () => {
  mocks.suggest.mockResolvedValue(suggest);
  const onChange = vi.fn();
  render(<CustomerDataSearchBox onChange={onChange} terms={[{ mode: "like", q: "thane" }]} />);
  fireEvent.change(screen.getByLabelText("Search all data"), { target: { value: "ul" } });
  fireEvent.mouseDown(await screen.findByText("Ulhasnagar"));
  expect(onChange).toHaveBeenCalledWith([{ mode: "like", q: "thane" }, { mode: "value", q: "Ulhasnagar", value: "place:ulhasnagar", label: "Ulhasnagar" }]);
});

it("shows exact counts, changes the scope and leaves a spelling out", async () => {
  mocks.counts.mockResolvedValue(counts);
  mocks.suggest.mockResolvedValue(suggest);
  mocks.words.mockResolvedValue([{ word: "ulhasnagar", how: "exact", customers: 1903 }, { word: "ulashnagar", how: "similar", customers: 278 }]);
  const terms: CustomerDataTerm[] = [{ mode: "like", q: "ulhasnagar" }];
  const onTerms = vi.fn(); const onScope = vi.fn();
  render(<CustomerDataSearchSummary franchise="all" onScope={onScope} onTerms={onTerms} scope="" terms={terms} />);
  expect(await screen.findByRole("button", { name: /Everywhere\s*2,650/ })).toBeTruthy();
  expect(screen.getByText(/150 only through a similar spelling · 40 with a data problem/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Calls and visits/ }));
  expect(onScope).toHaveBeenCalledWith("event");
  fireEvent.click(screen.getByRole("button", { name: "Spellings of ulhasnagar" }));
  const box = await screen.findByLabelText(/ulashnagar/);
  fireEvent.click(box);
  expect(onTerms).toHaveBeenCalledWith([{ mode: "like", q: "ulhasnagar", exclude: ["ulashnagar"] }]);
});

it("says while the index is still being built", async () => {
  mocks.counts.mockResolvedValue(counts);
  mocks.suggest.mockResolvedValue({ ...suggest, index: { total: 1000, left: 400, done_at: null, words_at: null } });
  render(<CustomerDataSearchSummary franchise="all" onScope={vi.fn()} onTerms={vi.fn()} scope="" terms={[{ mode: "like", q: "ul" }]} />);
  expect(await screen.findByText(/still being built \(600 of 1,000 customers\)/)).toBeTruthy();
});

it("waits for typing to pause before asking", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  mocks.suggest.mockResolvedValue(suggest);
  render(<CustomerDataSearchBox onChange={vi.fn()} terms={[]} />);
  fireEvent.change(screen.getByLabelText("Search all data"), { target: { value: "u" } });
  fireEvent.change(screen.getByLabelText("Search all data"), { target: { value: "ul" } });
  expect(mocks.suggest).not.toHaveBeenCalled();
  await act(async () => { vi.advanceTimersByTime(300); });
  await waitFor(() => expect(mocks.suggest).toHaveBeenCalledTimes(1));
});

it("explains why a customer matched", () => {
  render(<CustomerSearchWhyLine why={{ level: "similar", lines: [{ scope: "earlier", field: "Address", value: "Ulashnagar camp 3", source: "Walk-in", at: null }] }} />);
  expect(screen.getByText("Similar spelling")).toBeTruthy();
  expect(screen.getByText(/Matched: Earlier address: Ulashnagar camp 3 \(Walk-in\)/)).toBeTruthy();
});
