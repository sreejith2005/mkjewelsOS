import { parseAst } from "vite";
import type { Plugin } from "vite";

/**
 * ExcelJS ships one browser file that contains a whole cryptography library, and its own CSV support with a CSV and a date
 * library. The app uses neither worksheet passwords nor that CSV support (its CSV readers are its own). This leaves both
 * out of the build, with everything only they needed: over 100 KB gzip less to download. Reading and writing .xlsx is the
 * same code as before. Its library for random ids is replaced by the browser's own, and its copies of Node's streams, events and Buffer and its XML reader by
 * the few lines it needs of them. An unknown file layout (a new ExcelJS version) is left exactly as it is.
 */
const LEFT_OUT = new Set(["crypto", "../csv/csv", "uuid", "readable-stream", "saxes", "buffer"]);
const STUB = 'function(e,t){var r=function(){throw new Error("Worksheet passwords and ExcelJS CSV are not part of the JewelOS build")};t.exports=Object.assign(r,{createHash:r,randomBytes:r,getHashes:r})}';

/** ExcelJS asks this library only for v4 ids. */
const UUID = 'function(e,t){t.exports={v4:function(){var a=crypto.getRandomValues(new Uint8Array(16));a[6]=a[6]&15|64;a[8]=a[8]&63|128;return Array.from(a,function(x,i){return([4,6,8,10].includes(i)?"-":"")+(x+256).toString(16).slice(1)}).join("")}}}';

/**
 * ExcelJS uses Node's streams for two things only: its own buffer inherits the events of one, and each file of an opened
 * workbook is written to one, ended, and only then read or piped into that buffer. Anything else says so.
 */
const STREAMS = `function(e,t){var E=e("events").EventEmitter;class D extends E{}class P extends D{
constructor(){super();this.q=[];this.over=false}
write(c){if(this.over)throw new Error("write after end");this.q.push(c);return true}
end(c){if(c!=null)this.write(c);this.over=true;return this}
take(){if(!this.over)throw new Error("Live streams are not part of the JewelOS build");return this.q.splice(0)}
async*[Symbol.asyncIterator](){yield*this.take()}
pipe(d){Promise.resolve().then(()=>{for(const c of this.take())d.write(c);d.end()}).catch((x)=>this.emit("error",x));return d}
}D.Duplex=D;D.PassThrough=P;t.exports=D}`;
/** Node's events, as far as they go here: listeners in order, "once", and an "error" nobody listens to is thrown. */
const EVENTS = `function(e,t){class E{
on(n,f){((this._l??={})[n]??=[]).push(f);return this}
addListener(n,f){return this.on(n,f)}
once(n,f){const g=(...a)=>{this.off(n,g);f.apply(this,a)};g.f=f;return this.on(n,g)}
off(n,f){const l=this._l?.[n];if(l)this._l[n]=l.filter((x)=>x!==f&&x.f!==f);return this}
removeListener(n,f){return this.off(n,f)}
removeAllListeners(n){if(n===undefined)this._l={};else if(this._l)delete this._l[n];return this}
emit(n,...a){const l=this._l?.[n];if(!l?.length){if(n==="error")throw a[0];return false}for(const f of l.slice())f.apply(this,a);return true}
}E.EventEmitter=E;t.exports=E}`;
/**
 * ExcelJS asks its XML library for three events: a tag opens, text, a tag closes. A file that is not well formed is an
 * error, as before. What has not ended yet waits for the next piece. build/slimExceljs.test.ts compares it with the library.
 */
export const XML = String.raw`function(e,t){
var N={amp:"&",lt:"<",gt:">",quot:'"',apos:"'"},bad=/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/,fail=(m)=>{throw new Error("The file is not well-formed XML: "+m)};
var read=(v)=>{if(bad.test(v))fail("a character that is not allowed");return v.includes("&")?v.replace(/&([^;&]*;?)/g,(x,k)=>{var m=/^#(?:x([\da-f]+)|(\d+));$/i.exec(k),c=m&&(m[1]?parseInt(m[1],16):+m[2]);
if(m?!(c>31||c===9||c===10||c===13)||c>0x10ffff||c>0xd7ff&&c<0xe000:!k.endsWith(";")||!Object.hasOwn(N,k.slice(0,-1)))fail(x);return m?String.fromCodePoint(c):N[k.slice(0,-1)]}):v};
var tag=/<[^"'>]*(?:"[^"]*"[^"'>]*|'[^']*'[^"'>]*)*>/y,head=/<([^\s\/>"'=<!?]+)/y,attr=/\s+([^\s\/>"'=<]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y,tail=/\s*(\/?)>/y;
class S{constructor(){this.h={};this.s="";this.o=[];this.r=false}
on(n,f){this.h[n]=f}
write(c){try{this.go(this.s+c)}catch(x){this.h.error(x)}return this}
go(s){var till=(x,n)=>{var k=s.indexOf(x,n);return k<0?0:k+x.length},i=s.charCodeAt(0)===0xfeff&&!this.r?1:0,o=this.o,h=this.h;for(;;){var a=s.indexOf("<",i),z;if(a<0)break;
if(s.startsWith("<!--",a))z=till("-->",a+4);else if(s.startsWith("<![CDATA[",a))z=till("]]>",a);else if(s[a+1]==="?")z=till("?>",a);
else if(s[a+1]==="!"){var b=s.indexOf("[",a);z=till(">",a);if(b>a&&b<z){b=till("]",b);z=b&&till(">",b)}}
else{tag.lastIndex=a;z=tag.test(s)?tag.lastIndex:0}
if(z<=a)break;
if(a>i){var x=s.slice(i,a);if(x.includes("\r"))x=x.replace(/\r\n?/g,"\n");x=read(x);if(o.length)h.text(x);else if(x.trim())fail("text outside the document")}
i=z;if(s[a+1]==="!"||s[a+1]==="?")continue;
if(s[a+1]==="/"){var n=s.slice(a+2,z-1).trimEnd(),p=o.pop();if(!p||p.name!==n)fail("</"+n+">");h.closetag(p);continue}
head.lastIndex=a;var m=head.exec(s);if(!m)fail("<");if(!o.length&&this.r)fail("more than one document");this.r=true;var g={name:m[1],attributes:Object.create(null),isSelfClosing:false},w=head.lastIndex;
for(;;){attr.lastIndex=w;m=attr.exec(s);if(!m)break;if(m[1]in g.attributes)fail(m[1]+" twice");g.attributes[m[1]]=read((m[2]??m[3]).replace(/\r\n|[\t\r\n]/g," "));w=attr.lastIndex}
tail.lastIndex=w;m=tail.exec(s);if(!m||tail.lastIndex!==z)fail("<"+g.name);h.opentag(g);if(m[1]){g.isSelfClosing=true;h.closetag(g)}else o.push(g)}
this.s=s.slice(i)}
}t.exports={SaxesParser:S}}`;
/** Node's Buffer, as far as ExcelJS and its zip library use it: bytes made from text, base64 or other bytes, joined, cut, copied and read. */
const BUFFER = `function(e,t){var enc=new TextEncoder,dec=new TextDecoder("utf-8",{ignoreBOM:true});
var kind=(k)=>{k=String(k||"utf8").toLowerCase().replace("-","");if(!["utf8","base64","binary","latin1"].includes(k))throw new Error("Text encoding "+k+" is not part of the JewelOS build");return k};
class B extends Uint8Array{
static from(v,k){if(typeof v!=="string"){if(v==null)throw new TypeError("Nothing to read");return new B(v.buffer&&!(v instanceof Uint8Array)&&v.byteLength!==undefined?v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength):v)}
k=kind(k);if(k==="utf8")return new B(enc.encode(v));if(k==="base64"){v=v.replace(/[^A-Za-z0-9+/_-]/g,"").replace(/-/g,"+").replace(/_/g,"/");if(v.length%4===1)v=v.slice(0,-1);v=atob(v)}
var b=new B(v.length);for(var i=0;i<v.length;i++)b[i]=v.charCodeAt(i);return b}
static alloc(n){return new B(n)}
static allocUnsafe(n){return new B(n)}
static isBuffer(b){return b instanceof B}
static concat(l,n){n??=l.reduce((a,b)=>a+b.length,0);var b=new B(n),at=0;for(const x of l){b.set(at+x.length>n?x.subarray(0,n-at):x,at);at+=x.length;if(at>=n)break}return b}
slice(a,b){return this.subarray(a,b)}
copy(t,to=0,a=0,b=this.length){var x=this.subarray(a,Math.min(b,a+t.length-to));t.set(x,to);return x.length}
write(v,at=0,n,k){if(typeof n==="string")k=n;if(kind(k)==="utf8")return enc.encodeInto(v,this.subarray(at)).written;return B.from(v,k).copy(this,at)}
toString(k,a=0,b=this.length){var x=this.subarray(a,b);k=kind(k);if(k==="utf8")return dec.decode(x);var o="";for(var i=0;i<x.length;i+=8192)o+=String.fromCharCode.apply(null,x.subarray(i,i+8192));return k==="base64"?btoa(o):o}
}t.exports={Buffer:B}}`;
const STUBS: Readonly<Record<string, string>> = { buffer: BUFFER, uuid: UUID, "readable-stream": STREAMS, saxes: XML };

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
    for (const [name, target] of item.needs) if (modules.has(target)) { if (LEFT_OUT.has(name)) stubbed.set(target, STUBS[name] ?? STUB); else waiting.push(target); }
  }
  if (stubbed.size !== LEFT_OUT.size || [...stubbed.keys()].some((id) => kept.has(id))) return null;
  // The small streams stand on the same events module as the rest of ExcelJS.
  const events = [...kept].flatMap((id) => modules.get(id)!.needs).find(([name]) => name === "events")?.[1];
  if (!events || !kept.has(events)) return null;
  const parts = [...modules].flatMap(([id, item]) => id === events ? [`${id}:[${EVENTS},{}]`] : kept.has(id) ? [code.slice(item.start, item.end)] : stubbed.has(id) ? [`${id}:[${stubbed.get(id)!},{"events":${events}}]`] : []);
  return withoutOldPromise(`${code.slice(0, list.start)}{${parts.join(",")}}${code.slice(list.end)}`);
}

/** The zip library brings a Promise of its own for browsers without one, and takes the browser's when it is there: always, here. */
function withoutOldPromise(code: string): string {
  const start = code.search(/,36:\[function\(e,t,r\)\{\(function\(e\)\{var r,i,s=e\.MutationObserver/), close = "{immediate:36}]", end = code.indexOf(close, start);
  if (!code.includes('"undefined"!=typeof Promise?Promise:e("lie")') || start < 0 || end < start || end - start > 6_000) return code;
  return `${code.slice(0, start)},37:[function(e,t){t.exports=Promise},{}]${code.slice(end + close.length)}`;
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
