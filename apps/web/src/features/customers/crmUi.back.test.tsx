// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { pushPage } from "@/lib/backStack";
import { BackButton, Segmented } from "./crmUi";

afterEach(cleanup);
const wait = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

function Views() {
  const [view, setView] = useState<"overview" | "visits" | "purchases">("overview");
  const [filter, setFilter] = useState<"all" | "mine">("all");
  return (
    <div>
      <Segmented historyKey="demo-views" label="Views" onChange={setView} options={[{ value: "overview", label: "Overview" }, { value: "visits", label: "Visits" }, { value: "purchases", label: "Purchases" }]} value={view} />
      <Segmented label="Filter" onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "mine", label: "Mine" }]} value={filter} />
    </div>
  );
}

it("a view switch is one step back; a filter is not a step", async () => {
  window.history.replaceState(null, "", "/crm/client/MKC-1");
  render(<Views />);
  const length = window.history.length;
  fireEvent.click(screen.getByRole("button", { name: "Visits" }));
  fireEvent.click(screen.getByRole("button", { name: "Mine" }));
  await wait();
  expect(window.history.length).toBe(length + 1);
  await act(async () => { window.history.back(); await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(screen.getByRole("button", { name: "Overview" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "Mine" }).getAttribute("aria-pressed")).toBe("true");
});

it("the Back link goes one step back, and to the page it names when nothing came before", async () => {
  const fallback = vi.fn();
  window.history.replaceState(null, "", "/crm/database");
  const first = render(<BackButton label="Client database" onClick={fallback} />);
  fireEvent.click(screen.getByRole("button", { name: "Client database" }));
  expect(fallback).toHaveBeenCalledTimes(1);
  first.unmount();

  fallback.mockClear();
  pushPage("/crm/client/MKC-1");
  render(<BackButton label="Client database" onClick={fallback} />);
  fireEvent.click(screen.getByRole("button", { name: "Client database" }));
  await wait();
  expect(fallback).not.toHaveBeenCalled();
  expect(window.location.pathname).toBe("/crm/database");
});
