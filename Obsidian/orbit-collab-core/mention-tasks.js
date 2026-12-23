"use strict";

const { stableId } = require("../orbit-core/markdown/markdown");

const holderOf = (assignees, actor) => (assignees.includes(actor) ? actor : assignees[0] || actor);
const ownTaskId = (shared, holder) => stableId(`${shared}\0${holder}`);
const taskIdFor = (mention, holder) => ownTaskId(stableId(`accepted\0${mention.source.path}\0${mention.id}`), holder);
const madeTwice = (a, b) => Boolean(a.sourceId) && a.sourceId === b.sourceId && (a.createdAt !== b.createdAt || a.createdBy !== b.createdBy);

module.exports = { holderOf, ownTaskId, taskIdFor, madeTwice };
