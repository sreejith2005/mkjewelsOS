// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ filters: vi.fn() }));
vi.mock("./api", () => ({ loadCustomerListFilters: mocks.filters }));

import { crmReturnFor, goCrmBack, invalidateSharedListFilters, loadSharedListFilters, openFromCrm, recallView, rememberView, takePendingScroll } from "./crmSession";
import { resetCrmSessionState } from "./crmSessionReset";

/** A navigate that behaves like the app's: one new history entry per call. */
const navigate = vi.fn((to: string) => window.history.pushState({}, "", to));

beforeEach(() => { resetCrmSessionState(); window.history.replaceState({}, "", "/crm/master"); });
afterEach(() => { vi.resetAllMocks(); navigate.mockImplementation((to: string) => window.history.pushState({}, "", to)); });

it("goes back through the browser history to the page a customer was opened from", () => {
  const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
  openFromCrm(navigate, "/crm/master/c/MKC-100001", "Client database");
  expect(crmReturnFor("/crm/master/c/MKC-100001")?.label).toBe("Client database");
  goCrmBack(navigate, "/crm/master/c/MKC-100001", "/crm/master");
  // No new list entry is pushed: the browser's own Back is used.
  expect(back).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(crmReturnFor("/crm/master/c/MKC-100001")).toBeNull();
  expect(takePendingScroll("/crm/master")).toBe(0);
});

it("falls back when a page was opened directly, and never returns outside the CRM", () => {
  goCrmBack(navigate, "/crm/master/c/MKC-100001", "/crm/master");
  expect(navigate).toHaveBeenLastCalledWith("/crm/master");
  window.history.replaceState({}, "", "/tasks");
  openFromCrm(navigate, "/crm/master/c/MKC-100002", "Tasks");
  expect(crmReturnFor("/crm/master/c/MKC-100002")).toBeNull();
});

it("shares one filter read between screens, does not keep a failed one, and forgets everything on sign-out", async () => {
  mocks.filters.mockResolvedValue({ franchises: [] });
  await Promise.all([loadSharedListFilters("all"), loadSharedListFilters("all")]);
  expect(mocks.filters).toHaveBeenCalledTimes(1);
  invalidateSharedListFilters();
  mocks.filters.mockRejectedValueOnce(new Error("timeout"));
  await expect(loadSharedListFilters("all")).rejects.toThrow("timeout");
  await loadSharedListFilters("all");
  expect(mocks.filters).toHaveBeenCalledTimes(3);
  rememberView("review-tab", "same_name");
  openFromCrm(navigate, "/crm/master/c/MKC-100001", "Client database");
  resetCrmSessionState();
  expect(recallView("review-tab")).toBeUndefined();
  expect(crmReturnFor("/crm/master/c/MKC-100001")).toBeNull();
  await loadSharedListFilters("all");
  expect(mocks.filters).toHaveBeenCalledTimes(4);
});
