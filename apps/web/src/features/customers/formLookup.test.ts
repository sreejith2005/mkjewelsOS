import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ lookupForm: vi.fn() }));
vi.mock("@jewelos/data/customers/api", () => ({ lookupCustomerForForm: mocks.lookupForm }));

import { customerFormServices } from "./formLookup";

afterEach(() => { vi.clearAllMocks(); });

it("never fills a masked number into a form (0557)", async () => {
  mocks.lookupForm.mockResolvedValue({ primary_name: "Asha Mehta", billing_phone: "••••••1009" });
  const found = await customerFormServices.lookup("client_phone", "9820052801");
  expect(found?.details).toEqual({ primary_name: "Asha Mehta" });
});

it("passes on a CRM V2 customer's Client ID (0560)", async () => {
  mocks.lookupForm.mockResolvedValue({ primary_name: "Asha Mehta", client_code: "MKV-100021" });
  const found = await customerFormServices.lookup("client_phone", "9820052801");
  expect(found?.clientCode).toBe("MKV-100021");
});
