"use strict";

function projectError(app, error, action) {
  return require("../../orbit-core/runtime/error-text").actionError(error, cause => {
    require("../../orbit-core/runtime/frame").reportUncaught({ app }, cause, "projects.action-failed", { action });
  });
}

module.exports = { projectError };
