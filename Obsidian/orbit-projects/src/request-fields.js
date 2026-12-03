"use strict";

const field = list => Object.freeze(["operation", ...list]);

const PROJECTS_REQUEST_FIELDS = Object.freeze({
  "projects.list": field([]),
  "projects.set": field(["projects"]),
  "projects.status": field([]),
});

module.exports = { PROJECTS_REQUEST_FIELDS };
