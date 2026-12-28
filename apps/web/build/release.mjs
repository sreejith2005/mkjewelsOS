/**
 * Runs after `vite build` (owner 2026-12-26, migration 0651): a new version is shown to Super Admins first, and to
 * everyone once one of them publishes it. The live site therefore carries two versions side by side: the one everyone
 * has, copied from the live site itself, and the new one. index.html starts the version chosen on the device
 * (src/lib/release.ts), otherwise the one everyone has. /release.json lists them.
 *
 * Only for a production build on Vercel or Cloudflare Pages (docs/HOSTING.md). If the version everyone has cannot be copied, the build fails and the live
 * site stays as it is: an unpublished version must never reach everyone by accident.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ID = /^[0-9a-f]{7,40}$/;
const ASSET = /^\/assets\/[\w.~-]+$/;
const TAG = /[ \t]*<(?:script\b[^>]*\btype="module"[^>]*><\/script>|link\b[^>]*\brel="(?:modulepreload|stylesheet)"[^>]*\bhref="\/assets\/[^>]*>)\r?\n?/g;

/** A build's own start tags, as Vite wrote them into index.html. */
export function startTags(html) {
  const tags = (html.match(TAG) ?? []).map((tag) => tag.trim());
  const entry = tags.map((tag) => /^<script[^>]+src="([^"]+)"/.exec(tag)?.[1]).find(Boolean);
  if (!entry) throw new Error("index.html has no start file");
  return { entry, css: tags.flatMap((tag) => /rel="stylesheet"/.test(tag) ? [/href="([^"]+)"/.exec(tag)[1]] : []), tags };
}

/** Every file the build made with a name of its own (not public/, which both versions share). */
export function buildFiles(manifest) {
  const files = new Set();
  for (const entry of Object.values(manifest)) for (const file of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]) files.add(`/${file}`);
  return [...files].sort();
}

function checked(build) {
  if (!build || !ID.test(build.id) || !ASSET.test(build.entry) || !Array.isArray(build.files) || !build.files.length || !build.files.includes(build.entry)
    || ![...build.files, ...(build.css ?? [])].every((file) => typeof file === "string" && ASSET.test(file))
    || !Array.isArray(build.tags) || !build.tags.every((tag) => typeof tag === "string" && (tag.match(TAG) ?? []).join("").trim() === tag)) throw new Error("The live site's release.json is not readable");
  return build;
}

/** The version everyone has: the published one, else (nothing published yet) the one the live site starts by itself. */
export function everyonesBuild(live, published) {
  const builds = Array.isArray(live?.builds) ? live.builds : [];
  return builds.find((build) => build.id === published) ?? builds.find((build) => build.id === live.default) ?? null;
}

/** index.html that starts the version chosen on this device, else the first. Older pages look for the first start tag: the comment has everyone's. */
export function twoBuildHtml(html, builds) {
  const literal = JSON.stringify(builds.map(({ id, tags }) => ({ id, tags: tags.join("") }))).replaceAll("<", "\\u003c");
  const everyones = builds[0].tags.find((tag) => tag.startsWith("<script"));
  const start = `    <!-- ${everyones} -->\n    <script data-release>(()=>{const b=${literal};let w=null;try{w=localStorage.getItem("jewelos-release")}catch{}document.write((b.find((x)=>x.id===w)||b[0]).tags)})()</script>\n`;
  let placed = false;
  return html.replace(TAG, () => { if (placed) return ""; placed = true; return start; });
}

/** The production build this is, or null. RELEASE_SITE is the live site to copy from; Cloudflare does not tell its own address. */
export function productionBuild(env) {
  if (env.CF_PAGES === "1") {
    if (env.CF_PAGES_BRANCH !== "main") return null;
    if (env.RELEASE_TO_EVERYONE !== "1" && !/^https:\/\/[a-z0-9.-]+$/.test(env.RELEASE_SITE ?? "")) throw new Error("Set RELEASE_SITE to the address of the live site, for example https://app.mkjewels.net");
    return { id: env.CF_PAGES_COMMIT_SHA ?? "", site: env.RELEASE_SITE };
  }
  if (env.VERCEL_ENV !== "production") return null;
  return { id: env.VERCEL_GIT_COMMIT_SHA ?? "", site: env.RELEASE_SITE || `https://${env.VERCEL_PROJECT_PRODUCTION_URL || "mkjewels-os.vercel.app"}` };
}

async function read(fetcher, url, options) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(30_000) });
      if (response.status < 500 && response.status !== 429) return response;
      if (attempt >= 4) return response;
    } catch (error) { if (attempt >= 4) throw error; }
    await new Promise((resolve) => setTimeout(resolve, attempt * 500));
  }
}

/** What is published: an id, null for nothing yet, undefined when the database does not have 0651. */
async function publishedBuild(fetcher, env) {
  const response = await read(fetcher, `${env.VITE_SUPABASE_URL}/rest/v1/rpc/web_release_published`, { method: "POST", headers: { apikey: env.VITE_SUPABASE_ANON_KEY, "Content-Type": "application/json" }, body: "{}" });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`The published version could not be read (${response.status})`);
  const id = await response.json();
  return typeof id === "string" && ID.test(id) ? id : null;
}

export async function stageRelease({ dist, env, fetcher = fetch, now = new Date() }) {
  const build = productionBuild(env);
  if (!build || !ID.test(build.id)) return "Not a production build: one version.";
  const { id, site } = build;
  const html = await readFile(path.join(dist, "index.html"), "utf8");
  const files = buildFiles(JSON.parse(await readFile(path.join(dist, ".vite/manifest.json"), "utf8")));
  const next = { id, at: now.toISOString(), ...startTags(html), files };
  const save = (builds) => writeFile(path.join(dist, "release.json"), JSON.stringify({ builds, default: builds[0].id }));
  const alone = async (why) => { await save([next]); return `${why}: this version is for everyone.`; };
  if (env.RELEASE_TO_EVERYONE === "1") return alone("RELEASE_TO_EVERYONE is set");

  const published = await publishedBuild(fetcher, env);
  if (published === undefined) return alone("Migration 0651 is not applied");
  if (published === id) return alone("Already published");
  const answer = await read(fetcher, `${site}/release.json`, { headers: { Accept: "application/json" } });
  const text = answer.ok ? await answer.text() : null;
  // Before this feature every unknown address answered with index.html.
  if (text?.trimStart().startsWith("<") && published === null) return alone("The first version with staged updates");
  if (!text?.trimStart().startsWith("{")) throw new Error(`The live site's release.json could not be read (${answer.status}). Nothing was changed. To release to everyone at once set RELEASE_TO_EVERYONE=1.`);
  const found = everyonesBuild(JSON.parse(text), published);
  if (!found) throw new Error("The live site does not have the version everyone uses");
  const current = checked(found);
  if (current.id === id || (current.entry === next.entry && current.css.join() === next.css.join())) return alone("The app itself did not change");

  const own = new Set(files);
  const missing = current.files.filter((file) => !own.has(file));
  await mkdir(path.join(dist, "assets"), { recursive: true });
  for (let index = 0; index < missing.length; index += 12) await Promise.all(missing.slice(index, index + 12).map(async (file) => {
    const response = await read(fetcher, `${site}${file}`, {});
    if (!response.ok || (response.headers.get("content-type") ?? "").includes("text/html")) throw new Error(`${file} of the version everyone uses could not be copied (${response.status})`);
    await writeFile(path.join(dist, file.slice(1)), Buffer.from(await response.arrayBuffer()));
  }));
  await writeFile(path.join(dist, "index.html"), twoBuildHtml(html, [current, next]));
  await save([current, next]);
  return `Super Admins see ${id.slice(0, 7)} first; everyone keeps ${current.id.slice(0, 7)} (${missing.length} files copied).`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await stageRelease({ dist: fileURLToPath(new URL("../dist/", import.meta.url)), env: process.env }));
}
