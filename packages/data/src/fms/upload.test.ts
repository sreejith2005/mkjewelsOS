import { beforeEach, describe, expect, it, vi } from "vitest";
import { appendFmsUpload, getFmsUploadBatch } from "./upload";

const mock = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@jewelos/api-client/client", () => ({ getSupabase: () => mock }));

beforeEach(() => mock.rpc.mockReset());

describe("FMS upload data API", () => {
  it("preserves server-supplied classification and typed visible fields", async () => {
    mock.rpc.mockResolvedValue({ data: {
      id: "batch", status: "preview", totalRows: 2, counts: { new: 1, conflict: 1 }, mayWrite: true,
      rows: [{ row: 1, status: "new", values: [{ id: "qty", label: "Quantity", type: "number", value: 12 }] },
        { row: 2, status: "conflict", detail: "Conflicting source rows" }],
    }, error: null });
    const batch = await getFmsUploadBatch("batch", "new", 50);
    expect(mock.rpc).toHaveBeenCalledWith("get_fms_upload_batch", { p_batch_id: "batch", p_status: "new", p_offset: 50 });
    expect(batch.counts).toEqual({ new: 1, conflict: 1 });
    expect(batch.rows[0]?.values).toMatchObject([{ id: "qty", value: 12, type: "number" }]);
    expect(batch.rows[1]?.detail).toBe("Conflicting source rows");
  });

  it("reports a permission denial without treating a rejected chunk as imported", async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { message: "Upload batch is outside your access" } });
    await expect(appendFmsUpload("batch", 1, [{ id: "00001" }])).rejects.toThrow("Upload batch is outside your access");
  });
});
