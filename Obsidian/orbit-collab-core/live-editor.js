"use strict";

const core = require("../orbit-core/ui/live-editor");

function createLiveEditor(app, parent, options = {}) {
  const host = options && typeof options === "object" ? options : {};
  const forwarded = host.component || host.host || !host.owner
    ? host
    : { ...host, component: host.owner };
  return core.createLiveEditor(app, parent, forwarded);
}

module.exports = {
  ...core,
  createLiveEditor,
};
