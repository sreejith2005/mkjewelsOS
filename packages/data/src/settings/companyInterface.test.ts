import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc: api.rpc }) }));

import { readCompanyInterface } from "./companyInterface";
import { CompanyInterfaceConflictError, publishCompanyInterface } from "./companyInterfacePublish";

beforeEach(() => api.rpc.mockReset());

describe("readCompanyInterface", () => {
  it("returns the server's choice", async () => {
    api.rpc.mockResolvedValue({ data: { interface: "focus", revision: 2 }, error: null });
    await expect(readCompanyInterface()).resolves.toEqual({ status: "ok", setting: { interface: "focus", revision: 2 } });
    expect(api.rpc).toHaveBeenCalledWith("get_company_interface");
  });

  it("treats an older database without the setting as Classic, without retrying", async () => {
    api.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "not found" } });
    await expect(readCompanyInterface()).resolves.toEqual({ status: "unavailable" });
  });

  it("fails closed on an authorization error", async () => {
    api.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Account is not active" } });
    await expect(readCompanyInterface()).resolves.toEqual({ status: "denied" });
  });

  it("treats an unreadable answer as Classic", async () => {
    api.rpc.mockResolvedValue({ data: { interface: "custom-html", revision: 1 }, error: null });
    await expect(readCompanyInterface()).resolves.toEqual({ status: "unavailable" });
  });

  it("throws on transient failures so the last valid choice is kept", async () => {
    api.rpc.mockResolvedValue({ data: null, error: { code: "", message: "Failed to fetch" } });
    await expect(readCompanyInterface()).rejects.toBeTruthy();
  });
});

describe("publishCompanyInterface", () => {
  it("sends the expected revision and a request key, and returns only the confirmed value", async () => {
    api.rpc.mockResolvedValue({ data: { interface: "focus", revision: 1 }, error: null });
    await expect(publishCompanyInterface("focus", 0, "key-1")).resolves.toEqual({ interface: "focus", revision: 1 });
    expect(api.rpc).toHaveBeenCalledWith("set_company_interface_with_audit", { p_interface: "focus", p_expected_revision: 0, p_request_key: "key-1" });
  });

  it("reports a stale revision as a conflict", async () => {
    api.rpc.mockResolvedValue({ data: null, error: { code: "40001", message: "changed" } });
    await expect(publishCompanyInterface("focus", 0, "key-2")).rejects.toBeInstanceOf(CompanyInterfaceConflictError);
  });

  it("reports a refusal in plain words", async () => {
    api.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "denied" } });
    await expect(publishCompanyInterface("focus", 0, "key-3")).rejects.toThrow("Only the Super Admin can change the company interface.");
  });
});
