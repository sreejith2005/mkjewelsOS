// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY_CUSTOMER_LIST_FILTERS, type CustomerDataTerm } from "@jewelos/core";
import type { CustomerFoundLine, CustomerFoundPlaces } from "@jewelos/core/customerSearchPlaces";

const mocks = vi.hoisted(() => ({ places: vi.fn(), place: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerFoundPlaces: mocks.places, loadCustomerFoundPlace: mocks.place, loadCustomerDataWhy: vi.fn() }));
import { CustomerFoundIn } from "./CustomerFoundIn";

const line = (place: string, label: string, clients: number, only: number, term = 0, source = "Runo calling"): CustomerFoundLine => ({ term, place, label, clients, only, on: true, sources: [{ source, clients, only, on: true }] });
const answer = (lines: CustomerFoundLine[], total = 51): CustomerFoundPlaces => ({ total, lines });
const basic = answer([line("exhibition_called", "Exhibition they were called for", 43, 35), line("email", "Email", 8, 1, 0, "On the profile")]);
const example = { scope: "sheet", field: "Which Exhibhition", value: "Zqexpo Mumbai 2025", marks: [[0, 6]], source: "Runo calling", at: null, strength: "exact", how: "written", of: "zqexpo" };
beforeEach(() => { mocks.places.mockResolvedValue(basic); mocks.place.mockResolvedValue({ term: 0, place: "exhibition_called", label: "x", source: null, examples: [example], texts: null }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

let latest: readonly CustomerDataTerm[] = [];
function Harness({ terms = [{ mode: "like", q: "zqexpo" }], beside = true, onClose = () => undefined }: { terms?: CustomerDataTerm[]; beside?: boolean; onClose?: () => void }) {
  const [now, setNow] = useState<readonly CustomerDataTerm[]>(terms);
  latest = now;
  return <CustomerFoundIn beside={beside} filters={{ ...EMPTY_CUSTOMER_LIST_FILTERS, dataTerms: now }} onClose={onClose} onTerms={setNow} top={100} />;
}

it("lists every place with its clients and who is only there, and asks the server again when one is switched off", async () => {
  render(<Harness />);
  expect(await screen.findByText("51 clients")).toBeTruthy();
  expect(screen.getByText("43 · 35 only here")).toBeTruthy();
  expect(screen.getByText(/lines do not add up/)).toBeTruthy();
  mocks.places.mockResolvedValue({ total: 16, lines: [{ ...basic.lines[1]!, only: 3 }, { ...basic.lines[0]!, on: false }] });
  fireEvent.click(screen.getByRole("switch", { name: "Exhibition they were called for" }));
  // The switch moves at once; the counts follow, and the lines stay where they are.
  expect(screen.getByRole("switch", { name: "Exhibition they were called for" }).getAttribute("aria-checked")).toBe("false");
  expect(await screen.findByText("16 clients")).toBeTruthy();
  expect(screen.getByText("43 have it here")).toBeTruthy();
  expect(screen.getAllByRole("switch").map((item) => item.getAttribute("aria-label"))).toEqual(["Exhibition they were called for", "Email"]);
  expect(latest[0]!.off).toEqual([{ place: "exhibition_called", label: "Exhibition they were called for" }]);
  expect(mocks.places.mock.calls.at(-1)![0].dataTerms[0].off).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Turn all on" }));
  expect(latest[0]!.off).toBeUndefined();
});

it("Only this switches everything else off", async () => {
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "Only Email" }));
  expect(latest[0]!.off!.map((off) => off.place)).toEqual(["exhibition_called"]);
});

it("pressing a name shows examples with the match marked, then a sheet's texts with a switch each", async () => {
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: /^Exhibition they were called for/ }));
  const examples = await screen.findByRole("list", { name: "Examples from Exhibition they were called for" });
  expect(examples.querySelector("mark")?.textContent).toBe("Zqexpo");
  mocks.place.mockResolvedValue({ term: 0, place: "exhibition_called", label: "x", source: "Runo calling", examples: [], texts: [{ text: "zqexpo", written: "ZQEXPO", clients: 29 }, { text: "zqexpo mumbai 2025", written: "Zqexpo Mumbai 2025", clients: 14 }] });
  fireEvent.click(screen.getByRole("button", { name: "What is written in Runo calling" }));
  const box = await screen.findByRole("checkbox", { name: /Zqexpo Mumbai 2025/ });
  fireEvent.click(box);
  expect(latest[0]!.off).toEqual([{ place: "exhibition_called", label: "Exhibition they were called for", source: "Runo calling", text: "zqexpo mumbai 2025", written: "Zqexpo Mumbai 2025" }]);
  expect(screen.getByRole("switch", { name: "Exhibition they were called for (partly on)" })).toBeTruthy();
});

it("shows eight places, then the rest, and names the term when there are several", async () => {
  mocks.places.mockResolvedValue(answer([...Array.from({ length: 11 }, (_, i) => line(`p${i}`, `Place ${i}`, 20 - i, 0)), line("email", "Email", 5, 0, 1), line("name", "Name", 4, 0, 1)]));
  render(<Harness terms={[{ mode: "like", q: "zqexpo" }, { mode: "like", q: "stall" }]} />);
  expect(await screen.findByText("Place 7")).toBeTruthy();
  expect(screen.queryByText("Place 8")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
  expect(screen.getByText("Place 10")).toBeTruthy();
  expect(screen.getByText("zqexpo · Broad")).toBeTruthy(); expect(screen.getByText("stall · Broad")).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Email" }));
  expect(latest[0]!.off).toBeUndefined(); expect(latest[1]!.off).toHaveLength(1);
});

it("says while it loads, when it fails, and when the database is older", async () => {
  mocks.places.mockRejectedValueOnce(new Error("Failed to reach the server"));
  render(<Harness />);
  expect(screen.getByLabelText("Reading where it was found")).toBeTruthy();
  const alert = await screen.findByRole("alert");
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("51 clients")).toBeTruthy();
  cleanup();
  mocks.places.mockRejectedValueOnce(new Error("Could not find the function public.customer_search_places(p_request) in the schema cache"));
  render(<Harness />);
  expect((await screen.findByRole("alert")).textContent).toMatch(/waiting for an update/);
  cleanup();
  mocks.places.mockResolvedValue(answer([], 0));
  render(<Harness />);
  expect(await screen.findByText(/Nobody in this list/)).toBeTruthy();
});

it("is a dialog on a phone, and says while sheet rows are still being sorted", async () => {
  mocks.places.mockResolvedValue({ ...basic, sorting: { left: 1000, total: 4000 } });
  const onClose = vi.fn();
  render(<Harness beside={false} onClose={onClose} />);
  const dialog = await screen.findByRole("dialog", { name: "Found in" });
  expect(await within(dialog).findByText(/3,000 of 4,000 clients/)).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});
