import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@jewelos/api-client", () => ({ supabase: { functions: { invoke }, rpc: vi.fn() } }));
import { RecordingStartError, startRecordingSession } from "./recording";

const answered = (body: string, status: number) => ({ data: null, error: Object.assign(new Error("Edge Function returned a non-2xx status code"), { context: new Response(body, { status }) }) });
const start = () => startRecordingSession("device", "request").catch((reason: unknown) => reason);

describe("why a recording cannot start", () => {
  beforeEach(() => invoke.mockReset());

  it.each([
    ["recorder_not_configured", 503, /not connected to its server.*RECORDER_UPLOAD_URL and RECORDER_STREAM_URL/],
    ["origin_denied", 403, /not allowed from this web address/],
    ["recorder_request_denied", 403, /not be on the recording list/],
  ])("says what %s means", async (code, status, message) => {
    invoke.mockResolvedValue(answered(JSON.stringify({ error: code }), status));
    const reason = await start();
    expect(reason).toBeInstanceOf(RecordingStartError);
    expect((reason as Error).message).toMatch(message);
  });

  it.each([
    ["an unknown code", answered('{"error":"select * from secrets"}', 400)],
    ["an answer that is not ours", answered("<html>gateway</html>", 502)],
    ["no connection", { data: null, error: new Error("Failed to fetch") }],
  ])("stays general for %s and never shows what was sent back", async (_, result) => {
    invoke.mockResolvedValue(result);
    const reason = await start();
    expect(reason).toBeInstanceOf(Error);
    expect(reason).not.toBeInstanceOf(RecordingStartError);
    expect((reason as Error).message).toMatch(/^Recording is unavailable or access was refused/);
  });
});
