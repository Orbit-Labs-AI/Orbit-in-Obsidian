"use strict";

const { useEdition } = require("../../orbit-core/comments/edition");
const { TEAM_ADAPTER } = require("./team-adapter");

useEdition(TEAM_ADAPTER);
module.exports = require("../../orbit-core/comments/discussion");
