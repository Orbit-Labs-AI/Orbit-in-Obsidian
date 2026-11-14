'use strict';

require('./strings');
const constants = require('./constants');
const properties = require('./properties');
const settings = require('./settings');
const policy = require('./policy');
const reviews = require('./reviews');
const suite = require('./suite');

module.exports = {
  ...constants,
  ...properties,
  ...settings,
  ...policy,
  ...reviews,
  ...suite,
};
