import type { Plugin } from "vite";

type Chunk = Readonly<{ type: string; isEntry?: boolean; imports?: readonly string[]; viteMetadata?: Readonly<{ importedCss?: ReadonlySet<string> }> | undefined }>;

/** Everything the page has loaded before any lazy screen can open: the entry, what it imports, and their styles. */
export function startupFiles(bundle: Readonly<Record<string, Chunk>>): Set<string> {
  const files = new Set<string>();
  const visit = (file: string) => {
    const chunk = bundle[file];
    if (files.has(file) || chunk?.type !== "chunk") return;
    files.add(file);
    for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css);
    for (const next of chunk.imports ?? []) visit(next);
  };
  for (const [file, chunk] of Object.entries(bundle)) if (chunk.isEntry) visit(file);
  return files;
}

/**
 * Vite writes beside every lazy import the list of files to load ahead, and that list names the startup files too, though
 * they are always there already. This leaves those names out: the same files load at the same moment, with less to download.
 */
export function startupPreloadPlugin(): Plugin {
  let startup = new Set<string>();
  return {
    name: "jewelos:startup-preload",
    apply: "build",
    config: () => ({ build: { modulePreload: { resolveDependencies: (_file, deps, { hostType }) => hostType === "js" ? deps.filter((file) => !startup.has(file)) : deps } } }),
    generateBundle: { order: "pre", handler(_options, bundle) { startup = startupFiles(bundle as unknown as Record<string, Chunk>); } },
  };
}
