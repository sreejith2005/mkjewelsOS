import { describe, expect, it } from "vitest";

const source = () => import("./QueryStudioPage?raw").then((module) => module.default);

describe("Query Studio page", () => {
  it("runs only through the audited Query Studio functions, never a raw table or SQL text", async () => {
    const text = await source();
    expect(text).toContain("runQueryStudio");
    expect(text).not.toMatch(/\.rpc\(|\.from\(|supabase/);
    expect(text).toContain("parseQuerySql");
  });
});
