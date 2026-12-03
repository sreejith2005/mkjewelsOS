import { afterEach, describe, expect, it, vi } from "vitest";
import { createJewelosClient } from "@jewelos/api-client/client";

function mockDatabaseError(error: { code: string; message: string }, status: number) {
  const fetch = vi.fn(async () => Response.json(error, { status }));
  vi.stubGlobal("fetch", fetch);
  return {
    fetch,
    client: createJewelosClient({ url: "https://jewelos.example", anonKey: "test-key" }),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("JewelOS database timeout messages", () => {
  it("keeps the timeout code and gives an actionable message for a failed read", async () => {
    const { client, fetch } = mockDatabaseError({
      code: "57014",
      message: "canceling statement due to statement timeout",
    }, 500);

    const result = await client.rpc("get_permission_admin_context");

    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({
      code: "57014",
      message: "The request took too long. Please try again in a moment.",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not reissue a timed-out write", async () => {
    const { client, fetch } = mockDatabaseError({
      code: "57014",
      message: "canceling statement due to statement timeout",
    }, 500);

    const result = await client.from("user_profiles").update({ employee_name: "Synthetic" }).eq("id", "synthetic");

    expect(result.data).toBeNull();
    expect(result.error?.message).toMatch(/took too long/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("preserves permission errors and cancellations unrelated to a timeout", async () => {
    const denied = { code: "42501", message: "Permission management denied" };
    const canceled = { code: "57014", message: "canceling statement due to user request" };

    const deniedRequest = mockDatabaseError(denied, 403);
    expect((await deniedRequest.client.rpc("get_permission_admin_context")).error).toMatchObject(denied);

    const canceledRequest = mockDatabaseError(canceled, 500);
    expect((await canceledRequest.client.rpc("get_permission_admin_context")).error).toMatchObject(canceled);
  });
});
