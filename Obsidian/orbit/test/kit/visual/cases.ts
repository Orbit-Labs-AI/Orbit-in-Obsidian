import type { ReachFindingCode, ReachOptions } from "./reach.ts";

export interface Case {
  readonly name: string;
  readonly html: string;
  readonly options?: ReachOptions;
  readonly expect: readonly ReachFindingCode[];
  readonly basis: "chromium" | "css";
}

const FULL = "Quarterly planning notes for the kernel";
const LINE = "white-space:nowrap";
const GLYPH = `<div style="position:relative;width:200px;height:50px;overflow:hidden"><span>Fits well</span><span class="glyph" aria-hidden="true" style="position:absolute;right:-20px;bottom:-30px;font-size:80px">Q</span></div>`;
const CANVAS = `<div class="canvas" style="position:relative;width:100px;height:60px;overflow:hidden"><div style="position:absolute;left:300px;${LINE}">${FULL}</div></div>`;
const CLAMP = "display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;width:110px;overflow:hidden";

export const CASE_CSS = "*{box-sizing:border-box;font:14px/1.4 sans-serif}body{margin:8px}section{width:400px;margin-bottom:12px}.trunc{width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}";

export const CASES: readonly Case[] = [
  { name: "hard-clip", basis: "chromium", expect: ["text-clipped"], html: `<div style="width:90px;overflow:hidden;${LINE}">${FULL}</div>` },
  { name: "nested-clip-text", basis: "chromium", expect: ["text-clipped"], html: `<div style="width:100px;overflow:hidden"><div style="width:300px;overflow:hidden;${LINE}">${FULL}</div></div>` },
  { name: "nested-clip-ellipsis-wider", basis: "chromium", expect: ["text-clipped"], html: `<div style="width:100px;overflow:hidden"><div style="width:300px;overflow:hidden;text-overflow:ellipsis;${LINE}">${FULL}</div></div>` },
  { name: "nested-clip-button", basis: "chromium", expect: ["element-clipped"], html: `<div style="width:100px;overflow:hidden"><div style="width:300px;overflow:hidden;text-align:right"><button style="height:28px">Save</button></div></div>` },
  { name: "nested-clip-healthy", basis: "chromium", expect: [], html: `<div style="width:300px;overflow:hidden"><div style="width:290px;overflow:hidden;${LINE}">${FULL}</div></div>` },
  { name: "narrow-pane-wide-card", basis: "chromium", expect: ["text-clipped"], html: `<div style="width:240px;height:60px;overflow:hidden;border:1px solid #999"><div style="width:320px;overflow:hidden;border:1px solid #39c;border-radius:8px;padding:8px"><span style="${LINE}">${FULL} and more</span></div></div>` },
  { name: "ellipsis-cut-again", basis: "css", expect: ["text-clipped"], html: `<div style="width:60px;overflow:hidden"><div class="trunc" title="${FULL}">${FULL}</div></div>` },
  { name: "paint-contained", basis: "css", expect: ["text-clipped"], html: `<div style="width:100px;contain:paint;${LINE}">${FULL}</div>` },

  { name: "scroller-reaches-all", basis: "css", expect: [], html: `<div style="width:100px;overflow-x:auto"><div style="width:320px">${FULL}</div></div>` },
  { name: "scroller-cut-by-outer", basis: "chromium", expect: ["text-clipped"], html: `<div style="width:100px;overflow:hidden"><div style="width:300px;overflow-x:auto"><div style="width:320px;text-align:right">${FULL}</div></div></div>` },
  { name: "scroller-loses-its-start", basis: "css", expect: ["text-clipped"], html: `<div style="display:flex;justify-content:center;width:100px;overflow-x:auto"><span style="flex:none;${LINE}">${FULL}</span></div>` },
  { name: "scroller-right-to-left", basis: "css", expect: [], html: `<div dir="rtl" style="width:100px;overflow-x:auto;${LINE}">${FULL}</div>` },
  { name: "page-below-the-fold", basis: "css", expect: [], html: `<div style="height:3000px"></div><p>${FULL}</p>` },
  { name: "canvas-undeclared", basis: "css", expect: ["text-clipped"], html: CANVAS },
  { name: "canvas-pannable", basis: "css", expect: [], html: CANVAS, options: { pannable: ".canvas" } },

  { name: "abs-escapes-static-clipper", basis: "chromium", expect: [], html: `<div style="position:relative;height:60px"><div style="width:60px;height:20px;overflow:hidden"><div style="position:absolute;left:0;top:24px;${LINE}">${FULL}</div></div></div>` },
  { name: "abs-held", basis: "css", expect: ["text-clipped"], html: `<div style="position:relative;width:60px;height:20px;overflow:hidden"><div style="position:absolute;left:0;top:24px;${LINE}">${FULL}</div></div>` },
  { name: "abs-held-by-transform", basis: "css", expect: ["text-clipped"], html: `<div style="transform:translate(0);width:60px;height:20px;overflow:hidden"><div style="position:absolute;left:0;top:24px;${LINE}">${FULL}</div></div>` },
  { name: "fixed-escapes", basis: "css", expect: [], html: `<div style="position:relative;width:60px;height:20px;overflow:hidden"><div style="position:fixed;left:8px;top:8px;${LINE}">${FULL}</div></div>` },
  { name: "fixed-held-by-transform", basis: "css", expect: ["text-clipped"], html: `<div style="transform:translate(0);width:60px;height:20px;overflow:hidden"><div style="position:fixed;left:8px;top:8px;${LINE}">${FULL}</div></div>` },
  { name: "dialog-taller-than-win" + "dow", basis: "css", expect: ["element-clipped"], html: `<div style="position:fixed;left:0;top:0;width:300px;height:3000px"><button style="position:absolute;bottom:0">Save</button></div>` },

  { name: "title-full", basis: "chromium", expect: [], html: `<div class="trunc" title="${FULL}">${FULL}</div>` },
  { name: "title-open", basis: "chromium", expect: ["truncated-without-reveal"], html: `<div class="trunc" title="Open">${FULL}</div>` },
  { name: "title-outside", basis: "chromium", expect: [], html: `<div title="${FULL}"><div class="trunc">${FULL}</div></div>` },
  { name: "title-replaced-by-nearer", basis: "chromium", expect: ["truncated-without-reveal"], html: `<div title="${FULL}"><div class="trunc" title="Open">${FULL}</div></div>` },
  { name: "title-emptied-by-nearer", basis: "css", expect: ["truncated-without-reveal"], html: `<div title="${FULL}"><div class="trunc" title="">${FULL}</div></div>` },
  { name: "title-without-pointer", basis: "chromium", expect: ["truncated-without-reveal"], html: `<div title="${FULL}" style="pointer-events:none"><div class="trunc">${FULL}</div></div>` },
  { name: "title-over-split-text", basis: "chromium", expect: [], html: `<div class="trunc" title="Fix login for the kernel Alice Smith">Fix login for the kernel<span style="margin-left:6px">Alice Smith</span></div>` },
  { name: "title-on-touch", basis: "css", expect: ["truncated-without-reveal"], html: `<div class="trunc" title="${FULL}">${FULL}</div>`, options: { mode: "touch" } },
  { name: "description-hidden", basis: "chromium", expect: ["truncated-without-reveal"], html: `<div class="trunc" aria-describedby="d1">${FULL}</div><span id="d1" hidden>${FULL}</span>` },
  { name: "words-from-caller", basis: "css", expect: [], html: `<div class="trunc">${FULL}</div>`, options: { fullTextOf: () => FULL } },
  { name: "wrong-words-from-caller", basis: "css", expect: ["truncated-without-reveal"], html: `<div class="trunc">${FULL}</div>`, options: { fullTextOf: () => "Open" } },

  { name: "ellipsis-not-painted-block", basis: "css", expect: ["text-clipped"], html: `<div class="trunc" title="${FULL}"><div>${FULL}</div></div>` },
  { name: "ellipsis-not-painted-flex", basis: "css", expect: ["text-clipped"], html: `<div class="trunc" style="display:flex" title="${FULL}">${FULL}</div>` },
  { name: "line-clamp-bare", basis: "css", expect: ["truncated-without-reveal"], html: `<div style="${CLAMP}">${FULL}</div>` },
  { name: "line-clamp-title", basis: "css", expect: [], html: `<div style="${CLAMP}" title="${FULL}">${FULL}</div>` },
  { name: "link-shortened-with-title", basis: "css", expect: [], html: `<div class="trunc"><a href="#x" title="${FULL}">${FULL}</a></div>` },
  { name: "link-shortened-bare", basis: "css", expect: ["truncated-without-reveal"], html: `<div class="trunc"><a href="#x">${FULL}</a></div>` },
  { name: "button-swallowed-by-ellipsis", basis: "css", expect: ["element-clipped"], html: `<div class="trunc" title="${FULL}">${FULL} <button>Open</button></div>` },

  { name: "decor-shape", basis: "chromium", expect: [], html: `<div style="position:relative;width:200px;height:50px;overflow:hidden"><span>Fits well</span><i aria-hidden="true" style="position:absolute;right:-40px;bottom:-40px;width:90px;height:90px;background:#def"></i></div>` },
  { name: "decor-glyph", basis: "chromium", expect: ["text-clipped"], html: GLYPH },
  { name: "decor-glyph-ignored", basis: "chromium", expect: [], html: GLYPH, options: { ignore: ".glyph" } },
  { name: "visually-hidden", basis: "css", expect: [], html: `<span style="position:absolute;width:1px;height:1px;overflow:hidden;${LINE}">${FULL}</span>` },
];
