import type { Plugin } from "vite";

type Chunk = Readonly<{ type: string; isEntry?: boolean; imports?: readonly string[]; viteMetadata?: Readonly<{ importedCss?: ReadonlySet<string> }> | undefined }>;

/** A file and everything that has loaded with it once it runs: what it imports, and their styles. */
function loadedWith(bundle: Readonly<Record<string, Chunk>>, starts: readonly string[]): Set<string> {
  const files = new Set<string>();
  const visit = (file: string) => {
    const chunk = bundle[file];
    if (files.has(file) || chunk?.type !== "chunk") return;
    files.add(file);
    for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css);
    for (const next of chunk.imports ?? []) visit(next);
  };
  for (const file of starts) visit(file);
  return files;
}

/** Everything the page has loaded before any lazy screen can open: the entry, what it imports, and their styles. */
export function startupFiles(bundle: Readonly<Record<string, Chunk>>): Set<string> {
  return loadedWith(bundle, Object.entries(bundle).filter(([, chunk]) => chunk.isEntry).map(([file]) => file));
}

/** The files a lazy import written in `host` still has to load: not the startup files, and not what came with `host` itself. */
export function stillToLoad(bundle: Readonly<Record<string, Chunk>>, startup: ReadonlySet<string>, host: string, deps: readonly string[]): string[] {
  const here = loadedWith(bundle, [host]);
  return deps.filter((file) => !startup.has(file) && !here.has(file));
}

/**
 * Vite writes beside every lazy import the list of files to load ahead, and that list names the startup files and the
 * files of the screen the import is written in too, though they are always there already. This leaves those names out: the same files load at the same moment, with less to download.
 */
export function startupPreloadPlugin(): Plugin {
  let startup = new Set<string>();
  let files: Readonly<Record<string, Chunk>> = {};
  return {
    name: "jewelos:startup-preload",
    apply: "build",
    config: () => ({ build: { modulePreload: { polyfill: false, resolveDependencies: (_file, deps, { hostId, hostType }) => hostType === "js" ? stillToLoad(files, startup, hostId, deps) : deps } } }),
    generateBundle: { order: "pre", handler(_options, bundle) { files = bundle as unknown as Record<string, Chunk>; startup = startupFiles(files); } },
  };
}
