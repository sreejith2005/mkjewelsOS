import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(), signInWithPassword: vi.fn(),
  session: { user: { id: "u-1", email: "asha@example.test" } },
}));
vi.mock("@jewelos/api-client", () => ({ supabase: {
  functions: { invoke: mocks.invoke },
  auth: {
    getSession: async () => ({ data: { session: mocks.session }, error: null }),
    refreshSession: async () => ({ data: { session: mocks.session }, error: null }),
    signInWithPassword: mocks.signInWithPassword,
  },
} }));

import { changeOwnPassword } from "./api";

describe("changeOwnPassword", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.invoke.mockResolvedValue({ data: { success: true }, error: null }); mocks.signInWithPassword.mockResolvedValue({ data: {}, error: null }); });

  it("signs this device in again with the new password", async () => {
    await changeOwnPassword("old-one", "new-one");
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email: "asha@example.test", password: "new-one" });
  });
  it("leaves the session alone when the change was refused", async () => {
    mocks.invoke.mockResolvedValue({ data: { success: false }, error: null });
    await expect(changeOwnPassword("old-one", "new-one")).rejects.toThrow("could not be changed");
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });
  it("still reports the change when signing in again fails", async () => {
    mocks.signInWithPassword.mockRejectedValue(new Error("offline"));
    await expect(changeOwnPassword("old-one", "new-one")).resolves.toBeUndefined();
  });
});
