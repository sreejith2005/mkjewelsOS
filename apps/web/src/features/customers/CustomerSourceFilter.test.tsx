// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_CUSTOMER_LIST_FILTERS, type CustomerListFilters, type CustomerSourceChoices } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerSourceChoices: mocks.load }));
import { CustomerSourceFilter } from "./CustomerSourceFilter";

const choices: CustomerSourceChoices = {
  waiting: 0,
  sources: [{ value: "exhibition", label: "Exhibition", first: 12, any: 20 }, { value: "invite", label: "Offer or event invite", first: 0, any: 9 }],
  sheets: [{ value: "zoho", file: "Zoho CRM export", label: "ZOHO DATA", count: 7 }, { value: "crm_walkin", file: null, label: "JewelOS walk-in form", count: 1 }],
};
let now: CustomerListFilters;
function Page({ start = {} }: { start?: Partial<CustomerListFilters> }) {
  const [filters, setFilters] = useState<CustomerListFilters>({ ...EMPTY_CUSTOMER_LIST_FILTERS, ...start });
  now = filters;
  return <CustomerSourceFilter fallback={<p>The old list</p>} filters={filters} onChange={(patch) => setFilters((value) => ({ ...value, ...patch }))} onLoaded={() => undefined} />;
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("the Source filter", () => {
  it("ticks sources and sheets with their counts, and the ticks go with the switch", async () => {
    mocks.load.mockResolvedValue(choices);
    render(<Page />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Exhibition 12" }));
    expect(now.sources).toEqual(["exhibition"]);
    expect(screen.queryByRole("checkbox", { name: /Offer or event invite/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Any source" }));
    expect([now.sources, now.anySources]).toEqual([[], ["exhibition"]]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Offer or event invite 9" }));
    expect(now.anySources).toEqual(["exhibition", "invite"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "ZOHO DATA 7", hidden: true }));
    expect(now.sheets).toEqual(["zoho"]);
    expect(screen.getByText("Entered in JewelOS")).toBeTruthy();
  });
  it("says while clients are still being worked out", async () => {
    mocks.load.mockResolvedValue({ ...choices, waiting: 1200 });
    render(<Page />);
    expect(await screen.findByText(/worked out for 1,200 clients/)).toBeTruthy();
  });
  it("shows the old list when the database does not have the choices yet", async () => {
    mocks.load.mockRejectedValue(new Error("not found"));
    render(<Page />);
    expect(await screen.findByText("The old list")).toBeTruthy();
  });
});
