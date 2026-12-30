import { describe, expect, it } from "vitest";
import { employeeLoginName } from "./loginName";

describe("employee login names", () => {
  it("uses only the first and last words across both name fields", () => {
    expect(employeeLoginName("Asha Rekha", "Kumar Mehta")).toBe("ashamehta");
    expect(employeeLoginName("Asha Rekha Mehta", null)).toBe("ashamehta");
  });

  it("supports a single name and compacts punctuation", () => {
    expect(employeeLoginName("Asha", null)).toBe("asha");
    expect(employeeLoginName("Anne-Marie", "O'Neil")).toBe("annemarieoneil");
  });
});
