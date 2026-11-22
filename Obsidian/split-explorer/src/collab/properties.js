'use strict';

const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { IDENTITY_PLUGIN } = require('./constants');

function resolvePropertyOrder(app) {
  const fromCap = orbitOf(app).capability('identity')?.properties?.order;
  if (Array.isArray(fromCap) && fromCap.length) return fromCap;
  const fromPlugin = app?.plugins?.getPlugin?.(IDENTITY_PLUGIN)?.api?.properties?.order;
  if (Array.isArray(fromPlugin) && fromPlugin.length) return fromPlugin;
  return require('../../../orbit-core/collab/property-order').ORDER;
}

module.exports = {
  resolvePropertyOrder,
};
