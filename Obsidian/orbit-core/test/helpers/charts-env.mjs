import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { renderEnv } from "./render-dom.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ORBIT_CORE_ROOT = path.resolve(here, "../..");
const SVG_NS = "http://www.w3.org/2000/svg";

function moduleLoader(obsidian) {
  const cache = new Map();
  const load = absolute => {
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    if (absolute.endsWith(".css")) {
      module.exports = fs.readFileSync(absolute, "utf8");
      return module.exports;
    }
    const localRequire = specifier => {
      if (specifier === "obsidian") return obsidian;
      if (!specifier.startsWith(".")) throw new Error(`Unexpected module in test: ${specifier}`);
      let target = path.resolve(path.dirname(absolute), specifier);
      if (!path.extname(target)) target += ".js";
      return load(target);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", fs.readFileSync(absolute, "utf8"))(
      localRequire, module, module.exports, absolute, path.dirname(absolute),
    );
    return module.exports;
  };
  return relPath => load(path.join(ORBIT_CORE_ROOT, relPath));
}

function countingViewport(env, { width, height }) {
  env.viewportReads = 0;
  Object.defineProperty(env.win, "innerWidth", { configurable: true, get() { env.viewportReads += 1; return width; } });
  Object.defineProperty(env.win, "innerHeight", { configurable: true, get() { env.viewportReads += 1; return height; } });
}

export function chartsEnv(options = {}) {
  const { viewport = { width: 1280, height: 800 }, ...rest } = options;
  const env = renderEnv(rest);
  env.icons = [];
  const obsidian = {
    setIcon(element, icon) {
      env.icons.push(icon);
      const svg = element.ownerDocument.createElementNS(SVG_NS, "svg");
      svg.setAttribute("data-icon", icon);
      element.replaceChildren(svg);
    },
    Scope: class { register() {} },
    Platform: { isMobile: false },
    Notice: class {},
  };
  env.orbit = moduleLoader(obsidian);
  countingViewport(env, viewport);
  const proto = Object.getPrototypeOf(env.doc.body);
  if (!proto.chartsEnvExtended) {
    Object.defineProperty(proto, "chartsEnvExtended", { value: true });
    const matches = proto.matches;
    proto.matches = function matchesWithFocus(selector) {
      if (selector === ":focus-visible") return this.ownerDocument.activeElement === this;
      return matches.call(this, selector);
    };
  }
  env.host = (width = 640, height = 320) => {
    const host = env.doc.createElement("div");
    host.layoutWidth = width;
    host.layoutHeight = height;
    env.doc.body.appendChild(host);
    return host;
  };
  env.plotOf = chart => chart.el.querySelector(".orbit-ui-chart-plot");
  env.sizePlot = (chart, width, height) => {
    const plot = env.plotOf(chart);
    plot.layoutWidth = width;
    plot.layoutHeight = height;
    env.resize(plot, height);
    return plot;
  };
  env.pointer = (target, type, init = {}) => {
    const event = env.event(type, { bubbles: true, ...init });
    event.clientX = init.clientX ?? 0;
    event.clientY = init.clientY ?? 0;
    target.dispatchEvent(event);
    return event;
  };
  return env;
}
