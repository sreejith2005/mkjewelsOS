import type { Plugin } from "vite";

const NLP = /\/rrule\/dist\/esm\/nlp\/index\.js$/;
const STUB = 'const no = () => { throw new Error("Recurrence text is not part of the JewelOS build"); };\nexport { no as fromText, no as parseText, no as toText, no as isFullyConvertible };\n';

/**
 * rrule carries a writer and a reader of English sentences ("every week on Monday"). JewelOS only parses and expands rules
 * (packages/core/src/recurrence.ts) and has its own words for them, so the build leaves that part out. Rules work as before.
 */
export function slimRrulePlugin(): Plugin {
  return { name: "jewelos:slim-rrule", apply: "build", enforce: "pre", transform: (_code, id) => NLP.test(id.replaceAll("\\", "/")) ? { code: STUB, map: null } : null };
}
