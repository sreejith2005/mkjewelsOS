// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sources: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerSourcesSummary: mocks.sources }));

import { CustomerSourcesPanel } from "./CustomerSourcesPanel";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("lists every source of the customer with what it holds", async () => {
  mocks.sources.mockResolvedValue([{ source: "runo", label: "Runo calling", rank: 40, rows: 3, first_row_at: "2026-10-01T00:00:00Z", last_row_at: "2026-11-01T00:00:00Z",
    values: 5, shown_values: 2, fields_shown: ["City", "Occupation"], names: 1, phones: 1, identifiers: 0, contacts: 3 }]);
  render(<CustomerSourcesPanel clientCode="MKC-100001" refresh={0} />);
  expect(await screen.findByText("Runo calling")).toBeTruthy();
  expect(screen.getByText(/3 sheet rows · 5 values \(2 shown now\) · 3 contacts · 1 name · 1 number/)).toBeTruthy();
  expect(screen.getByText("Gives the value shown for: City, Occupation")).toBeTruthy();
});
