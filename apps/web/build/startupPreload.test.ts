// @vitest-environment node
import { expect, it } from "vitest";
import { startupFiles } from "./startupPreload";

it("counts the entry, what it imports and their styles, and nothing that opens later", () => {
  const chunk = (imports: string[] = [], css: string[] = [], isEntry = false) => ({ type: "chunk", isEntry, imports, viteMetadata: { importedCss: new Set(css) } });
  expect([...startupFiles({
    "index.js": chunk(["react.js", "shared.js"], ["index.css"], true), "react.js": chunk(["shared.js"]), "shared.js": chunk(["react.js"], ["shared.css"]),
    "page.js": chunk(["shared.js", "table.js"], ["page.css"]), "table.js": chunk(), "index.css": { type: "asset" },
  })].sort()).toEqual(["index.css", "index.js", "react.js", "shared.css", "shared.js"]);
});
