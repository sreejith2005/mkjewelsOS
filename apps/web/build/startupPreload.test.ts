// @vitest-environment node
import { expect, it } from "vitest";
import { startupFiles, stillToLoad } from "./startupPreload";

it("counts the entry, what it imports and their styles, and nothing that opens later", () => {
  const chunk = (imports: string[] = [], css: string[] = [], isEntry = false) => ({ type: "chunk", isEntry, imports, viteMetadata: { importedCss: new Set(css) } });
  expect([...startupFiles({
    "index.js": chunk(["react.js", "shared.js"], ["index.css"], true), "react.js": chunk(["shared.js"]), "shared.js": chunk(["react.js"], ["shared.css"]),
    "page.js": chunk(["shared.js", "table.js"], ["page.css"]), "table.js": chunk(), "index.css": { type: "asset" },
  })].sort()).toEqual(["index.css", "index.js", "react.js", "shared.css", "shared.js"]);
});

it("leaves out what came with the screen the import is written in, and keeps everything else", () => {
  const chunk = (imports: string[] = [], css: string[] = [], isEntry = false) => ({ type: "chunk", isEntry, imports, viteMetadata: { importedCss: new Set(css) } });
  const bundle = { "index.js": chunk([], [], true), "page.js": chunk(["table.js"], ["page.css"]), "table.js": chunk(["index.js"]), "panel.js": chunk(["table.js", "form.js"], ["panel.css"]), "form.js": chunk() };
  const startup = startupFiles(bundle);
  expect(stillToLoad(bundle, startup, "page.js", ["panel.js", "table.js", "form.js", "index.js", "page.css", "panel.css"])).toEqual(["panel.js", "form.js", "panel.css"]);
  // From a screen that has not loaded them, all of them are still named.
  expect(stillToLoad(bundle, startup, "index.js", ["page.js", "table.js", "page.css"])).toEqual(["page.js", "table.js", "page.css"]);
});
