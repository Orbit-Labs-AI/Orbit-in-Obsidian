import path from "node:path";
import { fileURLToPath } from "node:url";

import loader from "../../../orbit-testkit/loader.cjs";
import { renderEnv } from "./render-dom.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ORBIT_CORE_ROOT = path.resolve(here, "../..");
const SVG_NS = "http://www.w3.org/2000/svg";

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
  const sandbox = loader.createSandbox(obsidian, { globals: {} });
  env.orbit = relPath => sandbox.require(path.join(ORBIT_CORE_ROOT, relPath));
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
