"use strict";

function cacheAge(at, now = Date.now()) {
  return Number.isFinite(at) && at > 0 && at <= now ? now - at : Infinity;
}

module.exports = { cacheAge };
