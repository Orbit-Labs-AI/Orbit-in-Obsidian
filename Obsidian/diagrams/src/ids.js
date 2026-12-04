'use strict';

function subId(css, from, to) {
  if (!css || !from || from === to) return css;
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.replace(new RegExp(`#${escaped}(?![\\w-])`, 'g'), `#${to}`);
}

const HREF = /^(?:xlink:)?href$/;
const URL_RE = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;

function isolateIds(svg, tag) {
  const all = [...svg.querySelectorAll('*')];
  const map = new Map();
  for (const el of all) {
    for (const attr of el.attributes) {
      const refs = HREF.test(attr.name) && attr.value[0] === '#'
        ? [attr.value.slice(1)]
        : [...attr.value.matchAll(URL_RE)].map((r) => r[1]);
      for (const id of refs) {
        if (map.has(id) || id.startsWith(tag)) continue;
        const target = svg.querySelector(`[id="${CSS.escape(id)}"]`);
        if (target && target !== svg) {
          target.id = `${tag}-${id}`;
          map.set(id, target.id);
        }
      }
    }
  }
  if (!map.size) return;
  for (const el of all) {
    for (const attr of [...el.attributes]) {
      let next = attr.value;
      if (HREF.test(attr.name) && map.has(attr.value.slice(1))) {
        next = `#${map.get(attr.value.slice(1))}`;
      } else if (attr.value.includes('url(')) {
        next = attr.value.replace(URL_RE, (m, id) => (map.has(id) ? `url(#${map.get(id)})` : m));
      }
      if (next !== attr.value) el.setAttribute(attr.name, next);
    }
  }
  for (const style of svg.querySelectorAll('style')) {
    for (const [from, to] of map) style.textContent = subId(style.textContent, from, to);
  }
}

function renameCopy(svg, suffix) {
  const prefix = `${svg.id}${suffix}`;
  const root = svg.id;
  const names = new Map();
  for (const el of [svg, ...svg.querySelectorAll('[id]')]) {
    if (el.id && !el.id.startsWith(prefix)) {
      const next = `${el.id}${suffix}`;
      names.set(el.id, next);
      el.id = next;
    }
  }
  for (const el of [svg, ...svg.querySelectorAll('[aria-labelledby],[aria-describedby]')]) {
    for (const attr of ['aria-labelledby', 'aria-describedby']) {
      const value = el.getAttribute(attr);
      if (value) el.setAttribute(attr, value.split(/\s+/).map((id) => names.get(id) || id).join(' '));
    }
  }
  for (const style of svg.querySelectorAll('style')) {
    style.textContent = subId(style.textContent, root, names.get(root));
  }
}

module.exports = { isolateIds, renameCopy };
