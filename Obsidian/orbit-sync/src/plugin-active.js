"use strict";

function pluginActive(app, id) {
  const plugins = app?.plugins;
  return Boolean(plugins?.plugins?.[id] || plugins?.enabledPlugins?.has?.(id));
}

module.exports = { pluginActive };
