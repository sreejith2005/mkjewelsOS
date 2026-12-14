import { describe, expect, it } from "vitest";
import { readDatabaseRefusal } from "./refusal";

describe("database refusals (migration 0558)", () => {
  it("reads a refusal and gives it the status PostgREST would", () => {
    expect(readDatabaseRefusal('{"code": "53400", "hint": null, "details": null, "message": "Too many customer searches", "jewelos_refused": true}'))
      .toEqual({ code: "53400", message: "Too many customer searches", details: null, hint: null, status: 429 });
    expect(readDatabaseRefusal('{"code": "42501", "message": "You cannot open CRM V2", "jewelos_refused": true}')?.status).toBe(403);
  });
  it("leaves ordinary answers alone", () => {
    expect(readDatabaseRefusal('{"total": 3, "rows": []}')).toBeNull();
    expect(readDatabaseRefusal('{"jewelos_refused": false, "code": "x", "message": "y"}')).toBeNull();
    expect(readDatabaseRefusal('[{"jewelos_refused": true}]')).toBeNull();
    expect(readDatabaseRefusal(`{"jewelos_refused": true, "code": "42501", "message": "${"x".repeat(3000)}"}`)).toBeNull();
    expect(readDatabaseRefusal("not json \"jewelos_refused\"")).toBeNull();
  });
});
