// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CustomerDataCounts, CustomerDataSuggest, CustomerDataTerm, CustomerSearchWhy, CustomerSearchWhyLine } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ suggest: vi.fn(), words: vi.fn(), counts: vi.fn(), why: vi.fn(), rejected: vi.fn(), reject: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerDataSuggest: mocks.suggest, loadCustomerDataWords: mocks.words, loadCustomerDataCounts: mocks.counts, loadCustomerDataWhy: mocks.why, loadCustomerRejectedWords: mocks.rejected, rejectCustomerSearchWord: mocks.reject }));

import { CustomerDataSearchBox, CustomerDataSearchSummary, useCustomerDataWhy } from "./CustomerDataSearch";
import { CustomerMatchedStrip, CustomerSearchProofRow, rememberMatchedSearch } from "./CustomerSearchProof";
import { clearCrmSession } from "./crmSession";

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); clearCrmSession(); });
beforeEach(() => { mocks.rejected.mockResolvedValue({ can_save: false, words: [] }); });

const suggest: CustomerDataSuggest = {
  text: "ul",
  words: [{ word: "ulhasnagar", how: "starts", customers: 1903 }, { word: "ulwe", how: "starts", customers: 50 }],
  values: [{ code: "place:ulhasnagar", label: "Ulhasnagar", domain: "place", kind: "city" }],
  index: { total: 1000, left: 0, done_at: "2026-12-12T08:00:00Z", words_at: null },
};
const counts: CustomerDataCounts = {
  total: 2650, by_scope: { current: 1400, earlier: 1100, event: 360, remark: 61, sheet: 0 }, by_level: { confirmed: 2300, related: 200, similar: 150 }, data_problems: 40,
  by_strength: { exact: 2300, spelling: 150, within: 200 }, strength_by_scope: { event: { exact: 360 } },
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
  expect(screen.getByText(/40 with a data problem left out/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Calls and visits/ }));
  expect(onScope).toHaveBeenCalledWith("event");
  fireEvent.click(screen.getByRole("button", { name: "Change ulhasnagar · Broad" }));
  const box = await screen.findByLabelText(/ulashnagar/);
  fireEvent.click(box);
  expect(onTerms).toHaveBeenCalledWith([{ mode: "like", q: "ulhasnagar", exclude: ["ulashnagar"] }]);
});

it("says while the index is still being built", async () => {
  mocks.counts.mockResolvedValue(counts);
  mocks.suggest.mockResolvedValue({ ...suggest, index: { total: 1000, left: 400, done_at: null, words_at: null } });
  render(<CustomerDataSearchSummary franchise="all" onScope={vi.fn()} onTerms={vi.fn()} scope="" terms={[{ mode: "like", q: "ul" }]} />);
  expect(await screen.findByText(/being refreshed \(600 of 1,000 customers\)/)).toBeTruthy();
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

const proofLine = (value: string, patch: Partial<CustomerSearchWhyLine> = {}): CustomerSearchWhyLine => ({
  scope: "current", field: "Address", value, marks: [[0, 4]], source: "Walk-in form", at: null, strength: "exact", how: "written", of: "zqx", ...patch });
const terms: CustomerDataTerm[] = [{ mode: "like", q: "ahmednagar" }];

it("belongs the two controls to the last term, and a topic makes Broad Close", async () => {
  const onChange = vi.fn();
  render(<CustomerDataSearchBox onChange={onChange} terms={[{ mode: "like", q: "jewellers" }]} />);
  expect(screen.getByRole("button", { name: "Broad" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.change(screen.getByLabelText("Looking for"), { target: { value: "occupation" } });
  expect(onChange).toHaveBeenLastCalledWith([{ mode: "like", q: "jewellers", topic: "occupation", match: "close" }]);
  fireEvent.click(screen.getByRole("button", { name: "Exact" }));
  expect(onChange).toHaveBeenLastCalledWith([{ mode: "like", q: "jewellers", match: "exact" }]);
});

it("puts a value the text names exactly first", async () => {
  mocks.suggest.mockResolvedValue({ ...suggest, text: "CA", words: [], values: [{ code: "occupation:chartered-accountant", label: "Chartered Accountant", domain: "occupation", kind: null, exact: true }] });
  const onChange = vi.fn();
  render(<CustomerDataSearchBox onChange={onChange} terms={[]} />);
  fireEvent.change(screen.getByLabelText("Search all data"), { target: { value: "CA" } });
  await screen.findByText("Chartered Accountant · occupation");
  expect(screen.getAllByRole("option")[0]!.textContent).toContain("Chartered Accountant · occupation");
});

it("counts each strength, filters by a press, and offers what Exact did not find", async () => {
  mocks.suggest.mockResolvedValue(suggest);
  mocks.counts.mockResolvedValue(counts);
  const onStrength = vi.fn(); const onTerms = vi.fn();
  const view = render(<CustomerDataSearchSummary franchise="all" onScope={vi.fn()} onStrength={onStrength} onTerms={onTerms} scope="" terms={terms} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Spelling\s*150/ }));
  expect(onStrength).toHaveBeenCalledWith("spelling");
  view.unmount();
  mocks.counts.mockResolvedValue({ ...counts, total: 0, by_strength: {}, instead: [{ term: 0, q: "Jewellista", words: [{ word: "jewelista", customers: 1498 }] }] });
  render(<CustomerDataSearchSummary franchise="all" onScope={vi.fn()} onStrength={onStrength} onTerms={onTerms} scope="" terms={[{ mode: "like", q: "Jewellista", match: "exact" }]} />);
  expect(await screen.findByText(/No client has exactly "Jewellista"/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Search that instead" }));
  expect(onTerms).toHaveBeenCalledWith([{ mode: "like", q: "jewelista", match: "exact" }]);
});

it("says who was left out and adds them back", async () => {
  mocks.suggest.mockResolvedValue(suggest);
  mocks.counts.mockResolvedValue({ ...counts, left_out: { total: 420, only: { place: 420 } } });
  const onTerms = vi.fn();
  render(<CustomerDataSearchSummary franchise="all" onScope={vi.fn()} onTerms={onTerms} scope="" terms={[{ mode: "like", q: "jewellers", topic: "occupation", match: "close" }]} />);
  expect(await screen.findByText(/420 left out: the word is only in an address/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show" }));
  expect(onTerms).toHaveBeenCalledWith([{ mode: "like", q: "jewellers", topic: "occupation", match: "close", leftOut: true }]);
});

it("says when the counts fail, and asks again", async () => {
  mocks.suggest.mockResolvedValue(suggest);
  mocks.counts.mockRejectedValueOnce(new Error("x")).mockResolvedValue(counts);
  render(<CustomerDataSearchSummary franchise="all" onScope={vi.fn()} onTerms={vi.fn()} scope="" terms={terms} />);
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("button", { name: /Everywhere\s*2,650/ })).toBeTruthy();
});

it("a short word's spelling is unticked until chosen, and Not the same is saved for everyone", async () => {
  mocks.suggest.mockResolvedValue(suggest); mocks.counts.mockResolvedValue(counts); mocks.reject.mockResolvedValue(undefined);
  mocks.words.mockResolvedValue([{ word: "thane", how: "exact", customers: 900 }, { word: "thank", how: "similar", auto: false, customers: 1028 }]);
  mocks.rejected.mockResolvedValue({ can_save: true, words: [{ word: "thanu", by: "Boss", at: "2026-12-26" }] });
  const onTerms = vi.fn();
  render(<CustomerDataSearchSummary franchise="all" onScope={vi.fn()} onTerms={onTerms} scope="" terms={[{ mode: "like", q: "thane" }]} />);
  fireEvent.click(screen.getByRole("button", { name: "Change thane · Broad" }));
  const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: /^thank/ });
  expect(box.checked).toBe(false);
  fireEvent.click(box);
  expect(onTerms).toHaveBeenCalledWith([{ mode: "like", q: "thane", include: ["thank"] }]);
  fireEvent.click(await screen.findByRole("button", { name: "thank is not the same as thane" }));
  await waitFor(() => expect(mocks.reject).toHaveBeenCalledWith("thane", "thank", false));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Undo not the same: thanu" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Undo not the same: thanu" }));
  await waitFor(() => expect(mocks.reject).toHaveBeenCalledWith("thane", "thanu", true));
});

function Row({ codes = ["MKC-1"] }: { codes?: string[] }) {
  const why = useCustomerDataWhy(terms, codes, "");
  return <CustomerSearchProofRow code={codes[0]!} scope="" terms={terms} why={why} />;
}

it("shows two proof lines with the match marked, and the rest on one press", async () => {
  const page: CustomerSearchWhy = { "MKC-1": { level: "confirmed", strength: "exact", lines: [proofLine("line one"), proofLine("line two"), proofLine("line three")], more: 1 } };
  mocks.why.mockResolvedValueOnce(page).mockResolvedValueOnce({ "MKC-1": { level: "confirmed", strength: "exact", lines: [...page["MKC-1"]!.lines, proofLine("last four")], more: 0 } });
  const { container } = render(<Row />);
  expect(screen.getByRole("status", { name: "Loading the proof" })).toBeTruthy();
  await waitFor(() => expect(container.querySelectorAll("mark")).toHaveLength(2));
  expect(container.querySelector("mark")!.textContent).toBe("line");
  expect(container.querySelector("[title]")).toBeNull();
  const expander = screen.getByRole("button", { name: "2 more places" });
  expect(expander.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(expander);
  await waitFor(() => expect(container.querySelectorAll("mark")).toHaveLength(4));
  expect(mocks.why).toHaveBeenLastCalledWith(terms, ["MKC-1"], "");
  fireEvent.click(screen.getByRole("button", { name: "Show less" }));
  expect(container.querySelectorAll("mark")).toHaveLength(2);
});

it("never leaves the proof blank: a failure says so and can be retried", async () => {
  mocks.why.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ "MKC-1": { level: "confirmed", lines: [proofLine("line one")] } });
  const { container } = render(<Row />);
  expect(await screen.findByText(/Could not load the proof\./)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(container.querySelector("mark")).toBeTruthy());
});

it("drops an old page's proof when the page changes", async () => {
  let first: (value: CustomerSearchWhy) => void = () => undefined;
  mocks.why.mockImplementationOnce(() => new Promise((resolve) => { first = resolve; })).mockResolvedValueOnce({ "MKC-2": { level: "confirmed", lines: [proofLine("page two")] } });
  const view = render(<Row />);
  view.rerender(<Row codes={["MKC-2"]} />);
  expect(await screen.findByText("page")).toBeTruthy();
  await act(async () => { first({ "MKC-1": { level: "confirmed", lines: [proofLine("page one")] } }); });
  expect(screen.queryByText(/one/)).toBeNull();
});

it("a client opened from a search says why it matched; otherwise nothing is shown", async () => {
  mocks.why.mockResolvedValue({ "MKC-1": { level: "confirmed", lines: [proofLine("AHILYANAGAR", { field: "City", how: "another_name", strength: "other_name", of: "Ahmednagar" })] } });
  const none = render(<CustomerMatchedStrip clientCode="MKC-1" />);
  expect(none.container.innerHTML).toBe("");
  none.unmount();
  rememberMatchedSearch("MKC-1", terms, "");
  render(<CustomerMatchedStrip clientCode="MKC-1" />);
  expect(await screen.findByText(/another name of Ahmednagar/)).toBeTruthy();
  expect(window.location.href).not.toContain("ahmednagar");
  expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).not.toContain("ahmednagar");
  fireEvent.click(screen.getByRole("button", { name: "Hide" }));
  expect(screen.queryByText("Why this client matched")).toBeNull();
});
