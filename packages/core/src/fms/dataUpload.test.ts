import { describe, expect, it } from "vitest";
import { fmsStartMode } from "./startTrigger";
import { matchFmsUploadHeaders, validateFmsUploadSchema } from "./dataUpload";

const schema = { fields: [
  { id: "code", label: "Employee ID", aliases: ["Staff Code"], type: "identifier", required: true, unique: true, visible: true },
  { id: "date", label: "Attendance Date", aliases: [], type: "date", required: false, unique: true, visible: true },
] } as const;

describe("FMS upload schema", () => {
  it("recognizes data upload as its own workflow start mode", () => {
    expect(fmsStartMode("data_upload")).toBe("data_upload");
  });
  it("matches aliases and reorders incoming columns", () => {
    expect(matchFmsUploadHeaders(schema, [" attendance DATE ", "\uFEFFStaff Code", "Extra"])).toEqual({
      columns: { code: 1, date: 0 }, extras: ["Extra"], errors: [],
    });
  });
  it("blocks duplicate matches and missing key headers", () => {
    expect(matchFmsUploadHeaders(schema, ["Employee ID", "Staff Code"]).errors).toHaveLength(2);
  });
  it("requires a unique field and distinct labels and aliases", () => {
    expect(validateFmsUploadSchema({ fields: [{ ...schema.fields[0], unique: false }] })).toHaveLength(1);
    expect(validateFmsUploadSchema({ fields: [...schema.fields, { ...schema.fields[1], id: "other" }] })).toHaveLength(1);
  });
});
