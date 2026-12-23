import { expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ functions: { invoke } }) }));
import { startSender } from "./sender";

const refused = (status: number, body: object) => ({ data: null, error: Object.assign(new Error("non-2xx"), { context: new Response(JSON.stringify(body), { status }) }) });

it("says the real reason when Start fails", async () => {
  invoke.mockResolvedValueOnce(refused(500, { error: "Sending failed", step: "notification_sender_setup_failed 21000" }));
  await expect(startSender()).rejects.toThrow("Sending could not be started (notification_sender_setup_failed 21000).");
  invoke.mockResolvedValueOnce(refused(403, { error: "Only a Super Admin can start phone and email sending" }));
  await expect(startSender()).rejects.toThrow("Only a Super Admin");
  invoke.mockResolvedValueOnce(refused(404, {}));
  await expect(startSender()).rejects.toThrow("not installed yet");
  invoke.mockResolvedValueOnce({ data: null, error: new Error("Failed to send") });
  await expect(startSender()).rejects.toThrow("could not be reached");
});
