// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DataHealth, dataHealthOf } from "./SheetReadProblems";

afterEach(cleanup);
const now = Date.parse("2026-11-27T12:00:00Z");

it("shows a small status and names the failing sheet, the problem, the fix and the times in a panel", () => {
  render(<DataHealth now={now} items={[
    { source: "ahd_contact_list", label: "AHEMDABAD list", scheduled: true, last_run_at: "2026-11-27T11:55:00Z", rows_received: 10, failed: true,
      error: "sheet_tab_not_found:AHEMDABAD list", error_since: "2026-11-27T09:00:00Z", last_ok_at: "2026-11-27T08:55:00Z" },
    { source: "walkin", label: "Walk-in", scheduled: true, last_run_at: "2026-11-27T11:58:00Z", rows_received: 5, failed: false },
  ]} />);
  // Nothing opens by itself: the page is not pushed down.
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /1 sheet needs attention/ }));
  const panel = within(screen.getByRole("dialog", { name: "Data health" }));
  expect(panel.getByText("AHEMDABAD list")).toBeTruthy();
  expect(panel.getByText(/tab "AHEMDABAD list" is not in the Google Sheet/)).toBeTruthy();
  expect(panel.getByText(/Failing since/)).toBeTruthy();
  expect(panel.getByText(/Last good read/)).toBeTruthy();
  expect(panel.queryByText("Walk-in")).toBeNull();
  // The short code sits under Technical details.
  expect(panel.queryByText("sheet_tab_not_found:AHEMDABAD list")).toBeNull();
  fireEvent.click(panel.getByRole("button", { name: /Technical details/ }));
  expect(panel.getByText("sheet_tab_not_found:AHEMDABAD list")).toBeTruthy();
  fireEvent.click(panel.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("warns about a scheduled sheet not read for over 2 hours", () => {
  render(<DataHealth now={now} items={[{ source: "master_sheet", label: "MASTER DATABASE", scheduled: true, last_run_at: "2026-11-27T08:00:00Z", rows_received: 1, failed: false }]} />);
  fireEvent.click(screen.getByRole("button", { name: /1 sheet needs attention/ }));
  expect(screen.getByText(/Not read since/)).toBeTruthy();
  expect(screen.getByText("MASTER DATABASE")).toBeTruthy();
});

it("says the sheets are up to date only when a read is on record", () => {
  render(<DataHealth now={now} items={[{ source: "a", scheduled: true, last_run_at: "2026-11-27T11:59:00Z", rows_received: 1, failed: false }]} />);
  expect(screen.getByText("Sheets up to date")).toBeTruthy();
  cleanup();
  const { container } = render(<DataHealth now={now} items={[]} />);
  expect(container.textContent).toBe("");
  expect(dataHealthOf([], now).summary).toBe("Sheet status not available");
});
