// @vitest-environment node
import { mkdtemp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { stageRelease, startTags, twoBuildHtml } from "./release.mjs";

const OLD = "a".repeat(40), NEW = "b".repeat(40);
const page = (name) => `<!doctype html>\n<html>\n  <head>\n    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree" media="print" />\n    <title>JewelOS</title>\n    <script type="module" crossorigin src="/assets/index-${name}.js"></script>\n    <link rel="modulepreload" crossorigin href="/assets/shared.js">\n    <link rel="stylesheet" crossorigin href="/assets/index-${name}.css">\n  </head>\n  <body><div id="root"></div></body>\n</html>\n`;
const build = (id, name) => ({ id, at: "2026-12-26T10:00:00.000Z", ...startTags(page(name)), files: ["/assets/index-" + name + ".css", "/assets/index-" + name + ".js", "/assets/shared.js"] });
const env = { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: NEW, VITE_SUPABASE_URL: "https://db.example", VITE_SUPABASE_ANON_KEY: "anon", VERCEL_PROJECT_PRODUCTION_URL: "live.example" };
let dist, published, live, files;
const fetcher = vi.fn(async (url) => {
  if (url === "https://db.example/rest/v1/rpc/web_release_published") return published === undefined ? new Response("{}", { status: 404 }) : new Response(JSON.stringify(published));
  if (url === "https://live.example/release.json") return typeof live === "string" ? new Response(live) : new Response(JSON.stringify(live));
  const body = files[url.replace("https://live.example", "")];
  return body === undefined ? new Response("no", { status: 404 }) : new Response(body, { headers: { "content-type": "text/javascript" } });
});
beforeEach(async () => {
  dist = await mkdtemp(path.join(tmpdir(), "release-"));
  await mkdir(path.join(dist, "assets")); await mkdir(path.join(dist, ".vite"));
  await writeFile(path.join(dist, "index.html"), page("new"));
  await writeFile(path.join(dist, ".vite/manifest.json"), JSON.stringify({ "index.html": { file: "assets/index-new.js", css: ["assets/index-new.css"], isEntry: true }, "_s.js": { file: "assets/shared.js" } }));
  for (const file of ["index-new.js", "index-new.css", "shared.js"]) await writeFile(path.join(dist, "assets", file), "new");
  published = OLD; live = { builds: [build(OLD, "old")], default: OLD }; files = { "/assets/index-old.js": "old js", "/assets/index-old.css": "old css" };
});
afterEach(() => { fetcher.mockClear(); });
const run = (over = {}) => stageRelease({ dist, env: { ...env, ...over }, fetcher, now: new Date("2026-12-26T14:00:00Z") });
const html = () => readFile(path.join(dist, "index.html"), "utf8");
const release = async () => JSON.parse(await readFile(path.join(dist, "release.json"), "utf8"));
/** What a browser would write into the page for the version kept on the device. */
const starts = (text, kept) => { let out = ""; vm.runInNewContext(/<script data-release>(.*?)<\/script>/s.exec(text)[1], { document: { write: (tags) => { out = tags; } }, localStorage: { getItem: () => { if (kept === Error) throw new Error("blocked"); return kept; } } }); return out; };

it("keeps the published version for everyone and adds the new one beside it", async () => {
  expect(await run()).toContain("Super Admins see bbbbbbb first");
  expect(await release()).toMatchObject({ default: OLD, builds: [{ id: OLD, entry: "/assets/index-old.js" }, { id: NEW, entry: "/assets/index-new.js", css: ["/assets/index-new.css"], at: "2026-12-26T14:00:00.000Z" }] });
  expect(await readFile(path.join(dist, "assets/index-old.js"), "utf8")).toBe("old js");
  expect(await readFile(path.join(dist, "assets/shared.js"), "utf8")).toBe("new");
  const text = await html();
  for (const kept of [null, OLD, "gone", Error]) expect(starts(text, kept)).toContain("/assets/index-old.js");
  expect(starts(text, NEW)).toContain('<script type="module" crossorigin src="/assets/index-new.js"></script>'); expect(starts(text, NEW)).not.toContain("old");
  // Pages from before this feature read the first start tag, and must not be asked for the unpublished version.
  expect(/<script[^>]+type="module"[^>]+src="(\/assets\/[^"]+\.js)"/.exec(text)[1]).toBe("/assets/index-old.js");
  expect(text).toContain("fonts.googleapis.com"); expect(text.match(/data-release/g)).toHaveLength(1);
});
it("carries on from two versions: the published one stays, an unpublished one is replaced", async () => {
  const MID = "c".repeat(40);
  live = { builds: [build(OLD, "old"), build(MID, "mid")], default: OLD };
  await run(); expect((await release()).builds.map((item) => item.id)).toEqual([OLD, NEW]);
  published = MID; files = { "/assets/index-mid.js": "m", "/assets/index-mid.css": "m" };
  await writeFile(path.join(dist, "index.html"), page("new"));
  await run(); expect(await release()).toMatchObject({ default: MID, builds: [{ id: MID }, { id: NEW }] });
});
it("is one version before anything can be published, and in a preview", async () => {
  published = undefined; expect(await run()).toContain("for everyone"); expect((await release()).builds).toHaveLength(1); expect(await html()).toBe(page("new"));
  published = null; live = page("old"); expect(await run()).toContain("first version"); expect(await html()).toBe(page("new"));
  expect(await run({ VERCEL_ENV: "preview" })).toContain("one version");
});
it("stages the second version too when nobody pressed Publish yet", async () => {
  published = null; await run(); expect(await release()).toMatchObject({ default: OLD, builds: [{ id: OLD }, { id: NEW }] });
});
it("has nothing to publish when the app itself is the same", async () => {
  live = { builds: [build(OLD, "new")], default: OLD }; expect(await run()).toContain("did not change"); expect((await release()).builds).toHaveLength(1);
});
it("fails, leaving the site as it is, when the published version cannot be copied or read", async () => {
  files = {}; await expect(run()).rejects.toThrow("could not be copied"); expect(await readdir(dist)).not.toContain("release.json"); expect(await html()).toBe(page("new"));
  live = page("old"); await expect(run()).rejects.toThrow("RELEASE_TO_EVERYONE=1");
  expect(await run({ RELEASE_TO_EVERYONE: "1" })).toContain("for everyone");
  live = { builds: [{ ...build(OLD, "old"), files: ["/assets/index-old.js", "/assets/../../x"] }], default: OLD }; await expect(run()).rejects.toThrow("not readable");
  live = { builds: [{ ...build(OLD, "old"), tags: ["<script>alert(1)</script>"] }], default: OLD }; await expect(run()).rejects.toThrow("not readable");
});
it("cannot be broken out of by a tag", () => {
  const text = twoBuildHtml(page("new"), [build(OLD, "old"), build(NEW, "new")]);
  expect(text.slice(text.indexOf("data-release"), text.indexOf("</script>", text.indexOf("data-release")))).not.toContain("<script");
});
it("does the same on Cloudflare Pages, and only for main", async () => {
  const pages = { VERCEL_ENV: undefined, VERCEL_GIT_COMMIT_SHA: undefined, CF_PAGES: "1", CF_PAGES_BRANCH: "main", CF_PAGES_COMMIT_SHA: NEW, RELEASE_SITE: "https://live.example" };
  expect(await run({ ...pages, CF_PAGES_BRANCH: "feat/x" })).toContain("one version"); expect(await readdir(dist)).not.toContain("release.json");
  await expect(run({ ...pages, RELEASE_SITE: undefined })).rejects.toThrow("Set RELEASE_SITE"); expect(await readdir(dist)).not.toContain("release.json");
  expect(await run(pages)).toContain("Super Admins see bbbbbbb first");
  expect(await release()).toMatchObject({ default: OLD, builds: [{ id: OLD }, { id: NEW }] });
});
