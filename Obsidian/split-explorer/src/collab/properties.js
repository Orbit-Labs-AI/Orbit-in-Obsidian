'use strict';

const { ORDER } = require('../../../orbit-core/collab/properties');
const { orbitOf } = require('../../../orbit-core/runtime/capabilities');
const { IDENTITY_PLUGIN } = require('./constants');

const PROPERTY_ORDER = ORDER;

function resolvePropertyOrder(app) {
  const fromCap = orbitOf(app).capability('identity')?.properties?.order;
  if (Array.isArray(fromCap) && fromCap.length) return fromCap;
  const fromPlugin = app?.plugins?.getPlugin?.(IDENTITY_PLUGIN)?.api?.properties?.order;
  if (Array.isArray(fromPlugin) && fromPlugin.length) return fromPlugin;
  return PROPERTY_ORDER;
}

module.exports = {
  PROPERTY_ORDER,
  resolvePropertyOrder,
};
