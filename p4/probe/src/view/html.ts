/**
 * The probe view's HTML, as probe/build.ts writes it: one page, its style and its
 * one script inline (no external loads), a first tiny script in the head that
 * notes performance.now() before the rest is parsed. The big view is the same
 * page with inert JavaScript before the view's script, in the same script
 * element, so that its parse costs what a combined modeler's would: functions
 * that are declared and never called, generated from a fixed seed (one build,
 * one file).
 */

/** the big view's whole HTML: about the size of one widget with all seven modelers */
export const BIG_VIEW_BYTES = 3_400_000;

const CSS = `
:root { color-scheme: light dark; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
body { margin: 0; padding: 12px 16px 16px; background: Canvas; color: CanvasText; }
h1 { font-size: 16px; margin: 0 0 4px; }
h2 { font-size: 13px; margin: 14px 0 4px; color: GrayText; font-weight: 600; }
.status { margin: 0 0 10px; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 3px 12px; margin: 0 0 12px; }
dt { color: GrayText; }
dd { margin: 0; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
.buttons { display: flex; flex-wrap: wrap; gap: 6px; }
button { font: inherit; padding: 5px 10px; border-radius: 6px; border: 1px solid ButtonBorder; background: ButtonFace; color: ButtonText; cursor: pointer; }
button:disabled { opacity: 0.5; cursor: default; }
.outcome { min-height: 1.4em; margin: 8px 0 0; }
.events { margin: 0; padding-left: 30px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; color: GrayText; max-height: 240px; overflow: auto; }
.marks button { font-size: 12.5px; padding: 3px 8px; }
#probe-sentinel { position: fixed; inset: 0; pointer-events: none; visibility: hidden; }
`.trim();

/** a script's text made safe inside a script element: nothing in it may end the element or open a comment */
export function inlineSafe(js: string): string {
  return js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}

export function viewHtml(opts: {
  readonly script: string;
  readonly variant: "small" | "big";
  readonly bulk?: string;
}): string {
  const bulk = opts.bulk ?? "";
  const head =
    `window.__probeT0=performance.now();window.__probeVariant=${JSON.stringify(opts.variant)};` +
    `window.__probeBulkBytes=${Buffer.byteLength(bulk)};`;
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>designIQ Probe</title>",
    `<script>${head}</script>`,
    `<style>${CSS}</style>`,
    "</head>",
    '<body data-phase="boot">',
    '<main id="probe"><p>The designIQ Probe view is starting.</p></main>',
    `<script>${inlineSafe(bulk)}${inlineSafe(opts.script)}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** mulberry32: a small PRNG, so the bulk is the same on every build */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  "lane",
  "task",
  "gateway",
  "event",
  "flow",
  "pool",
  "decision",
  "rule",
  "input",
  "output",
  "team",
  "stream",
  "platform",
  "enabling",
  "context",
  "domain",
  "aggregate",
  "command",
  "policy",
  "actor",
  "value",
  "chain",
  "anchor",
  "component",
  "evolution",
  "inertia",
  "market",
  "pipeline",
  "submap",
  "note",
  "edge",
  "node",
];

/**
 * Inert JavaScript of at least `bytes` bytes: one function expression that runs
 * once and declares functions, classes and arrows no one calls, as a bundle's
 * module bodies would. Syntactically real (the browser parses it), side-effect
 * free but for one global with the count.
 */
export function inertBulk(bytes: number, seed = 20261211): string {
  if (bytes <= 0) return "";
  const r = prng(seed);
  const int = (n: number): number => Math.floor(r() * n);
  const word = (): string => WORDS[int(WORDS.length)] ?? "node";
  const parts: string[] = ['(function(){"use strict";'];
  let size = parts[0]!.length;
  let i = 0;
  // the closing line's length with a count of up to seven digits
  const end = "globalThis.__probeInertCount=0000000;})();\n";
  while (size + end.length < bytes) {
    const a = int(997) + 3;
    const b = int(8191) + 1;
    const c = int(31) + 2;
    let fn: string;
    switch (i % 7) {
      case 0:
        fn = `function f${i}(a,b){var x=a*${a}+${b};if(x>b){return[x,"${word()}${i}",{k:b,v:${c}}]}for(var j=0;j<${c};j++){x=(x^j)+${a}}return x}`;
        break;
      case 1:
        fn = `function f${i}(o){var r=[];for(var k in o){if(Object.prototype.hasOwnProperty.call(o,k)&&typeof o[k]==="${["string", "number", "object", "boolean"][int(4)]}"){r.push(k+":${word()}")}}return r.join(",")}`;
        break;
      case 2:
        fn = `function f${i}(s){switch(s){case ${a}:return"${word()}";case ${b}:return"${word()}-${word()}";default:return s+${c}}}`;
        break;
      case 3:
        fn = `class C${i}{constructor(v){this.v=v||[];this.t="${word()}"}get size(){return this.v.length+${c}}add(x){this.v.push(x*${a});return this}static of(){return new C${i}([${a},${b}])}}`;
        break;
      case 4:
        fn = `const g${i}=(p,q)=>p.map(e=>e*${a}).filter(e=>e%${c}!==0).reduce((s,e)=>s+e,q||${b});`;
        break;
      case 5:
        fn = `function s${i}(){return"${Array.from({ length: 6 + int(6) }, word).join(" ")}".split(" ").map(function(w,k){return k%2?w.toUpperCase():w})}`;
        break;
      default:
        fn = `async function h${i}(m){const t=await Promise.resolve(m&&m.${word()});try{return JSON.stringify({id:"${word()}_${b}",t:t,n:${a}})}catch(e){return null}}`;
    }
    parts.push(fn);
    size += fn.length + 1;
    i++;
  }
  parts.push(`globalThis.__probeInertCount=${i};})();`);
  return `${parts.join("\n")}\n`;
}
