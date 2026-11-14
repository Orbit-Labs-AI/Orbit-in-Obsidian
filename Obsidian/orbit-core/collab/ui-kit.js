"use strict";

// Collab extensions to `../ui/ui-kit`: team member avatar stacks and avatar filter pills.
const { t } = require("../runtime/i18n");
const kit = require("../ui/ui-kit");

const { el, button, popover, popSection, popRow } = kit;

function avatarStack(parent, logins = [], { renderPerson, max = 3 } = {}) {
  const stack = el(parent, "span", "orbit-ui-avatars"), list = [...new Set((logins || []).filter(Boolean))];
  for (const login of list.slice(0, max)) renderPerson?.(stack, login);
  if (list.length > max) el(stack, "span", "orbit-ui-avatars-more", `+${list.length - max}`);
  return stack;
}

// A filter by member: their avatars in a row, each a toggle (aria-pressed); several may be chosen, and while any is the
// others dim. Past `max` avatars the first max - 1 show and +n lists the rest in a popover with check marks (it stays
// open while you choose); Clear ends the filter. onChange gets the chosen logins. update() takes a new list of members
// and drops the chosen ones that left; set() chooses without calling onChange.
function avatarFilter(parent, { logins = [], selected = [], onChange, renderPerson, name = login => login, label, max = 6, title = "" } = {}) {
  const root = el(parent, "div", "orbit-ui-avatar-filter");
  root.setAttribute("role", "group");
  if (title) root.setAttribute("aria-label", title);
  let list = [], rest = [], chosen = new Set(selected), avatars = new Map(), more = null, clear = null;
  const sync = () => {
    root.classList.toggle("is-filtered", chosen.size > 0);
    for (const [login, node] of avatars) node.setAttribute("aria-pressed", String(chosen.has(login)));
    more?.setAttribute("aria-pressed", String(rest.some(login => chosen.has(login))));
    if (clear) clear.hidden = chosen.size === 0;
  };
  const changed = () => { sync(); onChange?.([...chosen]); };
  const toggle = login => { if (!chosen.delete(login)) chosen.add(login); changed(); };
  const render = () => {
    root.replaceChildren(); avatars = new Map();
    const shown = list.length > max ? list.slice(0, Math.max(0, max - 1)) : list;
    rest = list.slice(shown.length);
    for (const login of shown) {
      const node = renderPerson?.(root, login, { onClick: () => toggle(login) });
      if (!node) continue;
      node.removeAttribute("title"); node.dataset.login = login;
      if (label) node.setAttribute("aria-label", label(login));
      avatars.set(login, node);
    }
    more = null;
    if (rest.length) {
      more = button(root, { label: `+${rest.length}`, size: "small", variant: "quiet", tooltip: title || t("Members") });
      more.classList.add("orbit-ui-avatar-filter-more");
      const anchor = more;
      anchor.addEventListener("click", () => popover(anchor, panel => {
        const section = popSection(panel, title || t("Members"));
        for (const login of rest) {
          const item = popRow(section, { label: name(login), checked: chosen.has(login), onClick: () => { toggle(login); item.setAttribute("aria-pressed", String(chosen.has(login))); } });
          item.dataset.login = login;
        }
      }, { placement: "bottom-end" }));
    }
    clear = button(root, { label: t("Clear"), size: "small", variant: "quiet", onClick: () => { chosen.clear(); changed(); } });
    sync();
  };
  const update = next => {
    list = [...new Set((next || []).filter(Boolean))];
    for (const login of [...chosen]) if (!list.includes(login)) chosen.delete(login);
    render();
  };
  update(logins);
  return { el: root, get: () => [...chosen], set: next => { chosen = new Set((next || []).filter(login => list.includes(login))); sync(); }, update };
}

module.exports = {
  ...kit,
  avatarStack,
  avatarFilter,
};
