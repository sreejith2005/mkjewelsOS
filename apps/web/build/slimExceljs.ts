import { parseAst } from "vite";
import type { Plugin } from "vite";

/**
 * ExcelJS ships one browser file that contains a whole cryptography library, and its own CSV support with a CSV and a date
 * library. The app uses neither worksheet passwords nor that CSV support (its CSV readers are its own). This leaves both
 * out of the build, with everything only they needed: over 100 KB gzip less to download. Reading and writing .xlsx is the
 * same code as before. Its library for random ids is replaced by the browser's own. An unknown file layout (a new ExcelJS version) is left exactly as it is.
 */
const LEFT_OUT = new Set(["crypto", "../csv/csv", "uuid"]);
const STUB = 'function(e,t){var r=function(){throw new Error("Worksheet passwords and ExcelJS CSV are not part of the JewelOS build")};t.exports=Object.assign(r,{createHash:r,randomBytes:r,getHashes:r})}';

/** ExcelJS asks this library only for v4 ids. */
const UUID = 'function(e,t){t.exports={v4:function(){var a=crypto.getRandomValues(new Uint8Array(16));a[6]=a[6]&15|64;a[8]=a[8]&63|128;return Array.from(a,function(x,i){return([4,6,8,10].includes(i)?"-":"")+(x+256).toString(16).slice(1)}).join("")}}}';

type Node = Readonly<{ type: string; start: number; end: number }> & Readonly<Record<string, unknown>>;
type Module = Readonly<{ start: number; end: number; body: Node; needs: readonly (readonly [name: string, id: string])[] }>;

const keyOf = (property: Node): string => { const key = property.key as Node; return String(key.value ?? key.name); };

/** The numbered module list of a browserify file: `{1:[function(require,module,exports){…},{"./name":2}],…}`. */
function findModules(root: unknown): Node | null {
  if (!root || typeof root !== "object") return null;
  if (Array.isArray(root)) { for (const item of root) { const found = findModules(item); if (found) return found; } return null; }
  const node = root as Node;
  if (node.type === "ObjectExpression") {
    const properties = node.properties as readonly Node[];
    if (properties.length > 50 && properties.every((property) => (property.value as Node | undefined)?.type === "ArrayExpression")) return node;
  }
  for (const [key, value] of Object.entries(node)) if (key !== "type") { const found = findModules(value); if (found) return found; }
  return null;
}

export function slimExceljs(code: string): string | null {
  const list = findModules(parseAst(code));
  const entry = /\},\{\},\[(\d+)\]\)\(\d+\)/.exec(code.slice(-400))?.[1];
  if (!list || !entry) return null;
  const modules = new Map<string, Module>();
  for (const property of list.properties as readonly Node[]) {
    const [body, needs] = (property.value as Node).elements as readonly [Node, Node];
    modules.set(keyOf(property), { start: property.start, end: property.end, body, needs: (needs.properties as readonly Node[]).map((need) => [keyOf(need), String((need.value as Node).value)] as const) });
  }
  const kept = new Set<string>(); const stubbed = new Map<string, string>(); const waiting = [entry];
  while (waiting.length) {
    const id = waiting.pop()!;
    if (kept.has(id)) continue;
    const item = modules.get(id);
    if (!item) return null;
    kept.add(id);
    for (const [name, target] of item.needs) if (modules.has(target)) { if (LEFT_OUT.has(name)) stubbed.set(target, name === "uuid" ? UUID : STUB); else waiting.push(target); }
  }
  if (stubbed.size !== LEFT_OUT.size || [...stubbed.keys()].some((id) => kept.has(id))) return null;
  const parts = [...modules].flatMap(([id, item]) => kept.has(id) ? [code.slice(item.start, item.end)] : stubbed.has(id) ? [`${id}:[${stubbed.get(id)!},{}]`] : []);
  return `${code.slice(0, list.start)}{${parts.join(",")}}${code.slice(list.end)}`;
}

export function slimExceljsPlugin(): Plugin {
  return {
    name: "jewelos:slim-exceljs",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/exceljs/dist/exceljs.bare.min.js")) return null;
      const slim = slimExceljs(code);
      return slim ? { code: slim, map: null } : null;
    },
  };
}
