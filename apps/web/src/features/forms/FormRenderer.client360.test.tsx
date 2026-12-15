// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { FormTemplateDefinition } from "@jewelos/core";

const mocks = vi.hoisted(() => ({ access: { permissions: { "crm.view": true, "crm.version_two": true } as Record<string, boolean> } }));
vi.mock("@/auth/AuthContext", () => ({ useOptionalAuth: () => ({ access: mocks.access }) }));
vi.mock("./api", () => ({ uploadFormFile: vi.fn(), signedFormFileUrl: vi.fn() }));

import { FormRenderer } from "./FormRenderer";
import { FormCrmServicesContext } from "./crmServicesContext";

const enquiry: FormTemplateDefinition = { name: "Instagram enquiry", fields: [
  { key: "customer_name", label: "Customer name", type: "text", sortOrder: 0 },
  { key: "contact", label: "Phone number", type: "phone", sortOrder: 1 },
] };

afterEach(() => { cleanup(); mocks.access.permissions = { "crm.view": true, "crm.version_two": true }; });

it("names an existing CRM V2 customer and opens their Client 360 in a new tab, keeping the form (0560)", async () => {
  const lookup = vi.fn(async () => ({ details: { primary_name: "Asha" }, clientCode: "MKV-100021" }));
  render(<FormCrmServicesContext.Provider value={{ lookup }}><FormRenderer definition={enquiry} /></FormCrmServicesContext.Provider>);
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "+91 98765 43210" } });
  const link = await screen.findByRole("link", { name: "Open Client 360" }, { timeout: 2000 });
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("href")).toContain("MKV-100021");
  expect(screen.getByText(/Existing CRM V2 customer MKV-100021/)).toBeTruthy();
});

it("ignores an answer that arrives after the number was changed", async () => {
  let release: (value: { details: { primary_name: string }; clientCode: string }) => void = () => undefined;
  const lookup = vi.fn(() => new Promise<{ details: { primary_name: string }; clientCode: string }>((resolve) => { release = resolve; }));
  render(<FormCrmServicesContext.Provider value={{ lookup }}><FormRenderer definition={enquiry} /></FormCrmServicesContext.Provider>);
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "+91 98765 43210" } });
  await waitFor(() => expect(lookup).toHaveBeenCalledTimes(1), { timeout: 2000 });
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "+91 91234 56789" } });
  release({ details: { primary_name: "Old Answer" }, clientCode: "MKV-100099" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect((screen.getByLabelText(/^Customer name/) as HTMLInputElement).value).toBe("");
  expect(screen.queryByText(/MKV-100099/)).toBeNull();
});

it("shows no link to someone without CRM V2", async () => {
  mocks.access.permissions = { "crm.view": true };
  const lookup = vi.fn(async () => ({ details: { primary_name: "Asha" }, clientCode: "MKV-100021" }));
  render(<FormCrmServicesContext.Provider value={{ lookup }}><FormRenderer definition={enquiry} /></FormCrmServicesContext.Provider>);
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "+91 98765 43210" } });
  await waitFor(() => expect((screen.getByLabelText(/^Customer name/) as HTMLInputElement).value).toBe("Asha"), { timeout: 2000 });
  expect(screen.queryByRole("link", { name: "Open Client 360" })).toBeNull();
});
