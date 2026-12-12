// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sources: vi.fn(), prefs: vi.fn(), save: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerSourcesSummary: mocks.sources, loadCustomerViewPrefs: mocks.prefs, saveCustomerViewPrefs: mocks.save }));

import { CustomerSourcesPanel, CustomizeViewDrawer } from "./CustomerViewPrefs";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("hides a section, moves one, chooses the opening tab and the timeline order, and saves the view", async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(<CustomizeViewDrawer onClose={onClose} onSave={onSave} prefs={{}} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Products looked at" }));
  fireEvent.click(screen.getByRole("button", { name: "Move Family and referrals up" }));
  fireEvent.change(screen.getByLabelText("Opens on"), { target: { value: "activity" } });
  fireEvent.change(screen.getByLabelText("Timeline order"), { target: { value: "earliest" } });
  fireEvent.click(screen.getByRole("button", { name: "Save view" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  const saved = onSave.mock.calls[0]?.[0] as { order: string[]; hidden: string[]; default_tab: string; timeline_sort: string };
  expect(saved.hidden).toEqual(["products"]);
  expect(saved.order.indexOf("family")).toBeLessThan(saved.order.indexOf("appointments"));
  expect(saved.default_tab).toBe("activity");
  expect(saved.timeline_sort).toBe("earliest");
});

it("resets the view to the default", async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<CustomizeViewDrawer onClose={vi.fn()} onSave={onSave} prefs={{ hidden: ["products"] }} />);
  fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({}));
});

it("lists every source of the customer with what it holds", async () => {
  mocks.sources.mockResolvedValue([{ source: "runo", label: "Runo calling", rank: 40, rows: 3, first_row_at: "2026-10-01T00:00:00Z", last_row_at: "2026-11-01T00:00:00Z",
    values: 5, shown_values: 2, fields_shown: ["City", "Occupation"], names: 1, phones: 1, identifiers: 0, contacts: 3 }]);
  render(<CustomerSourcesPanel clientCode="MKC-100001" refresh={0} />);
  expect(await screen.findByText("Runo calling")).toBeTruthy();
  expect(screen.getByText(/3 sheet rows · 5 values \(2 shown now\) · 3 contacts · 1 name · 1 number/)).toBeTruthy();
  expect(screen.getByText("Gives the value shown for: City, Occupation")).toBeTruthy();
});
