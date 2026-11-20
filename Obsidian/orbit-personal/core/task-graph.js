"use strict";

const { createTaskGraph } = require("../../orbit-core/tasks/task-graph");

module.exports = createTaskGraph({
  inlineReason: "This checkbox takes its parent from its indentation in its note. Indent it there.",
});
