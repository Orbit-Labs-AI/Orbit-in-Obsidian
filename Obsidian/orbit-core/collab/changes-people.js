"use strict";

const kit = require("./ui-kit");
const { personColor } = require("./person-style");
const { t } = require("../runtime/i18n");
const agentTags = () => require("./agent-tags");

function identityApi(app) { const api = app?.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
const membersOf = app => { try { return identityApi(app)?.getMembers?.() || []; } catch { return []; } };
const nameOf = (members, login) => (login ? members.find(member => member?.id === login)?.label || login : t("Unknown"));

function person(app, parent, login, options = {}) {
  const unknown = login ? {} : { emptyLabel: t("Unknown"), emptyInitials: "?" };
  try { const node = identityApi(app)?.renderPerson?.(parent, login, { ...options, ...unknown }); if (node) return node; } catch {}
  const initials = login ? login.slice(0, 2).toUpperCase() : "?";
  const node = options.onClick
    ? kit.button(parent, { label: initials, variant: "quiet", onClick: event => { event.preventDefault(); event.stopPropagation(); options.onClick(login); } })
    : kit.el(parent, "span", "", initials);
  node.classList.add("orbit-person", "orbit-changes-unknown");
  if (login) node.style.setProperty("--orbit-person-hue", String(personColor(login)));
  return node;
}

function peopleLanes(app) {
  return Object.freeze({
    title: () => t("Members"),
    name: login => nameOf(membersOf(app), login),
    only: name => t("Only changes by {name}", { name }),
    render: (parent, login, options = {}) => person(app, parent, login, { members: membersOf(app), ...options }),
    none: () => ({ icon: "users", text: t("No changes by the chosen members here.") }),
    author(parent, comment) {
      const members = membersOf(app);
      person(app, parent, comment.author, { members });
      if (comment.agent) agentTags().renderAgentTags(parent, { agent: comment.agent, authors: comment.authors, members });
      else kit.el(parent, "span", "orbit-changes-comment-name", nameOf(members, comment.author));
    },
  });
}

module.exports = { peopleLanes, person, membersOf, nameOf };
