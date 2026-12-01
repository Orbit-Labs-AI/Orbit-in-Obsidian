'use strict';

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ID_CHAR = /[\w-]/;

function replaceCssId(css, from, to) {
  if (!css || !from || from === to) return css;
  const needle = `#${from}`;
  let index = css.indexOf(needle);
  if (index === -1) return css;
  let out = '';
  let cursor = 0;
  while (index !== -1) {
    const end = index + needle.length;
    if (end === css.length || !ID_CHAR.test(css[end])) {
      out += css.slice(cursor, index) + `#${to}`;
      cursor = end;
    }
    index = css.indexOf(needle, end);
  }
  return out + css.slice(cursor);
}

function isolateIds(svg, tag) {
  const refs = new Set();
  const all = [...svg.querySelectorAll('*')];
  for (const el of all) {
    for (const a of el.attributes) {
      if ((a.name === 'href' || a.name === 'xlink:href') && a.value.startsWith('#')) refs.add(a.value.slice(1));
      else if (a.value.includes('url(')) for (const r of a.value.matchAll(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g)) refs.add(r[1]);
    }
  }
  const rename = new Map();
  for (const id of refs) {
    if (id.startsWith(tag)) continue;
    const target = svg.querySelector(`[id="${CSS.escape(id)}"]`);
    if (target && target !== svg) rename.set(id, `${tag}-${id}`);
  }
  if (!rename.size) return;
  for (const [from, to] of rename) svg.querySelector(`[id="${CSS.escape(from)}"]`).id = to;
  for (const el of all) {
    for (const a of [...el.attributes]) {
      let value = a.value;
      if ((a.name === 'href' || a.name === 'xlink:href') && rename.has(value.slice(1))) value = `#${rename.get(value.slice(1))}`;
      else if (value.includes('url(')) value = value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (all2, q, id) => (rename.has(id) ? `url(#${rename.get(id)})` : all2));
      if (value !== a.value) el.setAttribute(a.name, value);
    }
  }
  for (const style of svg.querySelectorAll('style')) {
    let css = style.textContent;
    for (const [from, to] of rename) css = replaceCssId(css, from, to);
    style.textContent = css;
  }
}

function renameCopy(svg, suffix) {
  const prefix = `${svg.id}${suffix}`;
  const rename = new Map();
  for (const el of [svg, ...svg.querySelectorAll('[id]')]) {
    if (el.id && !el.id.startsWith(prefix)) rename.set(el, `${el.id}${suffix}`);
  }
  const names = new Map([...rename].map(([el, to]) => [el.id, to]));
  const root = svg.id;
  for (const [el, to] of rename) el.id = to;
  for (const el of [svg, ...svg.querySelectorAll('[aria-labelledby], [aria-describedby]')]) {
    for (const name of ['aria-labelledby', 'aria-describedby']) {
      const value = el.getAttribute(name);
      if (value) el.setAttribute(name, value.split(/\s+/).map(id => names.get(id) || id).join(' '));
    }
  }
  for (const style of svg.querySelectorAll('style')) {
    style.textContent = replaceCssId(style.textContent, root, names.get(root));
  }
}

module.exports = { escapeRegex, isolateIds, renameCopy };
