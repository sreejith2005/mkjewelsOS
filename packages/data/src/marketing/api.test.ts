import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ rpc: vi.fn(), upload: vi.fn(), remove: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => ({ rpc: db.rpc, storage: { from: () => ({ upload: db.upload, remove: db.remove }) } }) }));
vi.mock("../runtime", () => ({ newRequestKey: () => "key", uploadBody: (file: unknown) => file }));
import { readWork, recordWork } from "./api";

const file = (name: string) => ({ name, size: 10 }) as unknown as File;
const update = (files: readonly File[]) => ({ outputs: [{ id: "o", done: 2 }], note: " ", on: "2026-12-24", links: ["a.com/b"], files, finish: true, short: false, result: null });
const item = { id: "i", version: 3 };
beforeEach(() => { db.rpc.mockReset(); db.upload.mockReset().mockResolvedValue({ error: null }); db.remove.mockReset().mockResolvedValue({ error: null }); });

describe("one save for one update", () => {
  it("sends the files first and everything else in one call", async () => {
    db.rpc.mockResolvedValue({ data: 4, error: null });
    await recordWork("t", item, update([file("shop.JPG")]));
    expect(db.upload).toHaveBeenCalledWith("t/activity/i/key.jpg", expect.anything(), { contentType: "image/jpeg", upsert: false });
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(db.rpc).toHaveBeenCalledWith("marketing_simple_record", { p_id: "i", p_version: 3, p_data: { outputs: [{ id: "o", done: 2 }], note: null, on: "2026-12-24", finish: true, short: false, links: ["a.com/b"], files: [{ path: "t/activity/i/key.jpg", file_name: "shop.JPG" }] } });
    expect(db.remove).not.toHaveBeenCalled();
  });
  it("records nothing when a file does not arrive, and takes the others away", async () => {
    db.upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "network" } });
    await expect(recordWork("t", item, update([file("a.jpg"), file("b.jpg")]))).rejects.toThrow("b.jpg: network");
    expect(db.rpc).not.toHaveBeenCalled(); expect(db.remove).toHaveBeenCalledWith(["t/activity/i/key.jpg"]);
  });
  it("takes the files away when the save is refused", async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: "Someone else changed this just now." } });
    await expect(recordWork("t", item, update([file("a.jpg")]))).rejects.toThrow();
    expect(db.remove).toHaveBeenCalledTimes(1);
  });
  it("refuses a file type before sending anything", async () => {
    await expect(recordWork("t", item, update([file("a.exe")]))).rejects.toThrow(/Choose a photo/);
    expect(db.upload).not.toHaveBeenCalled();
  });
});

it("reads on until it has all the work", async () => {
  const rows = Array.from({ length: 1300 }, (_, index) => ({ id: String(index) }));
  db.rpc.mockImplementation(async (_: string, args: { p_offset: number }) => ({ data: { total: rows.length, rows: rows.slice(args.p_offset, args.p_offset + 600) }, error: null }));
  const work = await readWork({ from: "2026-12-01", to: "2026-12-31", done: true });
  expect([work.total, work.rows.length, db.rpc.mock.calls.length]).toEqual([1300, 1300, 3]);
});
