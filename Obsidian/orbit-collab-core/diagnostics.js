"use strict";

const core = require("../orbit-core/runtime/diagnostics");

function diagnosticsFile(month, login, device) {
  const rel = core.diagnosticsFile(month, login, device);
  return rel.startsWith("diagnostics/") ? rel : `diagnostics/${rel}`;
}

module.exports = {
  ...core,
  diagnosticsFile,
};
