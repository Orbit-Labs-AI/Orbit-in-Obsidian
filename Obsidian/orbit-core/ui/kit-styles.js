"use strict";

const KIT_LAYER_ORDER = Object.freeze([
  "tokens", "base", "loading", "overlay", "controls", "people", "structures",
  "charts", "stats", "dates", "pickers", "review", "lists", "diff", "timeline", "explorer", "flash",
]);
const KIT_EAGER_LAYERS = Object.freeze(["tokens", "base", "loading", "overlay", "controls"]);
const KIT_STYLE_ATTRIBUTE = "data-orbit-kit";
const KIT_BUILD = typeof __ORBIT_SUITE_BUILD__ === "string" && __ORBIT_SUITE_BUILD__
  ? __ORBIT_SUITE_BUILD__ : "0.0.0+0";

let bound = null;
function runtime() {
  if (bound) return bound;
  bound = require("./kit-styles-runtime");
  bound.registerKitLayer("people", [() => require("../styles/collab-people.css")]);
  bound.registerKitLayer("structures", [() => require("../styles/structures.css")]);
  bound.registerKitLayer("charts", [() => require("../styles/charts.css")]);
  bound.registerKitLayer("stats", [() => require("../styles/stats.css")]);
  bound.registerKitLayer("dates", [() => require("../styles/date-picker.css")]);
  bound.registerKitLayer("pickers", [() => require("../styles/pickers.css")]);
  bound.registerKitLayer("review", [() => require("../styles/trajectory.css")]);
  bound.registerKitLayer("lists", [() => require("../styles/windowed-list.css")]);
  bound.registerKitLayer("diff", [
    () => require("../styles/changes.css"),
    () => require("../styles/diff-view.css"),
  ]);
  bound.registerKitLayer("timeline", [() => require("../styles/timeline.css")]);
  bound.registerKitLayer("explorer", [() => require("../styles/split-explorer.css")]);
  bound.registerKitLayer("flash", [() => require("../styles/flash.css")]);
  return bound;
}

module.exports = {
  KIT_LAYER_ORDER,
  KIT_EAGER_LAYERS,
  KIT_BUILD,
  KIT_STYLE_ATTRIBUTE,
  get KIT_LAYER_SOURCES() { return runtime().KIT_LAYER_SOURCES; },
  compareKitBuild: (left, right) => runtime().compareKitBuild(left, right),
  kitLayerText: layer => runtime().kitLayerText(layer),
  ensureKitStyles: (target, layer, owner) => runtime().ensureKitStyles(target, layer, owner),
  releaseKitStyles: owner => runtime().releaseKitStyles(owner),
  registerKitLayer: (layer, readers) => runtime().registerKitLayer(layer, readers),
};
