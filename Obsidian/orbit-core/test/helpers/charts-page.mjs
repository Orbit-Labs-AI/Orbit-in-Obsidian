import loader from "../../../orbit-testkit/loader.cjs";
import { setIcon } from "../../../orbit-testkit/obsidian/controls.mjs";
import { Scope } from "../../../orbit-testkit/obsidian/dialogs.mjs";
import { openPage } from "./page.mjs";

export function watchLayout({ clock, dom, win }) {
  const { counts } = dom, { version } = dom.realmOf(win), { requestAnimationFrame } = win;
  const seen = { outsideFrames: 0, afterWrites: 0, forced: 0 };
  let frame = null, inFrame = false, laidOut = version(), reads = counts.layoutReads;
  clock.onFrame({ after() { laidOut = version(); } });
  win.requestAnimationFrame = callback => requestAnimationFrame(at => {
    if (frame?.at !== at) frame = { at, version: version() };
    inFrame = true;
    try { callback(at); } finally { inFrame = false; }
  });
  Object.defineProperty(counts, "layoutReads", {
    enumerable: true,
    get: () => reads,
    set(next) {
      if (next > reads) {
        if (!inFrame) seen.outsideFrames += 1;
        else if (version() !== frame.version) seen.afterWrites += 1;
        if (version() !== laidOut) seen.forced += 1;
        laidOut = version();
      }
      reads = next;
    },
  });
  return seen;
}

export function chartsPage(globals) {
  const page = openPage(), { dom, doc, win } = page, layout = watchLayout(page), viewport = { reads: 0 };
  for (const [name, value] of Object.entries({ innerWidth: 1280, innerHeight: 800 })) {
    Object.defineProperty(win, name, { get() { viewport.reads += 1; return value; } });
  }
  const sandbox = loader.createSandbox({ setIcon, Scope, Platform: { isMobile: false }, Notice: class {} }, { globals: loader.mergeGlobals(dom.globals(), globals) });
  const size = (element, width, height) => {
    dom.place(element, { width, height });
    return element;
  };
  const plotOf = chart => chart.el.querySelector(".orbit-ui-chart-plot");
  return {
    ...page, layout, viewport, size, plotOf,
    orbit: path => sandbox.source("orbit-core/" + path),
    host: (width = 640, height = 320) => size(doc.body.createDiv(), width, height),
    sizePlot: (chart, width, height) => size(plotOf(chart), width, height),
    point: (target, x, y = 0) => target.dispatchEvent(new win.PointerEvent("pointermove", { bubbles: true, cancelable: true, clientX: x, clientY: y })),
    reset() {
      for (const counted of [dom.counts, layout, viewport]) for (const name of Object.keys(counted)) counted[name] = 0;
    },
  };
}
