"use strict";

const { createTaskGraph } = require("../orbit-core/tasks/task-graph");

module.exports = createTaskGraph({
  nonFormalKinds: ["mention", "request"],
  inlineReason: "This to-do takes its parent from its list indentation in the note. Indent it there, or convert it to a task first.",
});
