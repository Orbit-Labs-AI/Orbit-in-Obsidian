"use strict";
// Orbit Personal: the names the activity view shows. The log knows two sides (local-history.js): the account, shown as
// "Me" unless the person gave the account a name of their own, and OUTSIDE, which is no account and gets its label here.
const { OUTSIDE } = require("./local-history");
const { t } = require("@upstream/orbit-collab-core/i18n");

// The view's roster ({ id, label } entries, as Identity's getMembers gives them) with both sides named.
function roster(members, actor) {
  const named = member => typeof member?.label === "string" && Boolean(member.label.trim());
  const list = (Array.isArray(members) ? members : []).filter(member => member && member.id !== OUTSIDE)
    .map(member => (member.id === actor && !named(member) ? { ...member, label: t("Me") } : member));
  if (actor && !list.some(member => member.id === actor)) list.push({ id: actor, label: t("Me") });
  list.push({ id: OUTSIDE, label: t("Outside") });
  return list;
}

module.exports = { roster };
