"use strict";

function projectError(app, error, action) {
  return require("../../orbit-core/ui/action-error").actionError(error, { app }, "projects.action-failed", action);
}

module.exports = { projectError };
