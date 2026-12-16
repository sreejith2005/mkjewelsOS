// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Database, Gauge } from "lucide-react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CrmV2Frame } from "./CrmV2Frame";

let width = 1600;
beforeEach(() => {
  width = 1600; window.localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: width >= Number(/min-width: (\d+)/.exec(query)?.[1] ?? 0), addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const items = [{ id: "dashboard", label: "Dashboard", href: "/crm", Icon: Gauge }, { id: "clients", label: "Client Database", href: "/crm/master", Icon: Database }] as const;
const navigate = vi.fn(); const onNew = vi.fn();
const show = () => render(<CrmV2Frame current="clients" items={items} navigate={navigate} store="v1" walkin={{ canRegister: true, onNew }}>Page</CrmV2Frame>);

it("is wide where there is room, and keeps a person's choice", () => {
  show();
  expect(within(screen.getByRole("navigation", { name: "CRM V1" })).getByRole("link", { name: "Client Database" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(screen.getByRole("button", { name: "Fold the CRM sidebar" }));
  expect(screen.getByRole("button", { name: "Open the CRM sidebar" }).getAttribute("aria-expanded")).toBe("false");
  cleanup(); show();
  expect(screen.getByRole("button", { name: "Open the CRM sidebar" })).toBeTruthy();
});

it("stays narrow on a small computer or tablet, whatever was chosen on a wide one", () => {
  window.localStorage.setItem("jewelos.crm-sidebar", "wide");
  width = 1300; show();
  expect(screen.getByRole("button", { name: "Fold the CRM sidebar" })).toBeTruthy();
  cleanup(); width = 1024; show();
  expect(screen.queryByRole("button", { name: /the CRM sidebar/ })).toBeNull();
  expect(screen.getByRole("link", { name: "Dashboard" })).toBeTruthy();
});

it("opens as a menu on a phone and closes when a page or New Walk-in is chosen", () => {
  width = 390; show();
  const opener = screen.getByRole("button", { name: /CRM V1\s*Client Database/ });
  fireEvent.click(opener);
  fireEvent.click(within(screen.getByRole("dialog", { name: "CRM V1" })).getByRole("link", { name: "Dashboard" }));
  expect(navigate).toHaveBeenCalledWith("/crm");
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(opener);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "New Walk-in" }));
  expect(onNew).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});
