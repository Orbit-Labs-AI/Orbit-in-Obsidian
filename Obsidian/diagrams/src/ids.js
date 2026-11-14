'use strict';

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Mermaid 11.13 gives some markers fixed ids (sequence arrows and numbers, C4 arrows), so two
// diagrams in one window share them and a hidden copy can blank the other's markers. Every
// referenced id inside an svg gets the svg's own prefix, in attributes and in its style rules.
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
    for (const [from, to] of rename) css = css.replace(new RegExp(`#${escapeRegex(from)}(?![\\w-])`, 'g'), `#${to}`);
    style.textContent = css;
  }
}

// A copy shown next to its original gets ids of its own, after isolateIds has given the referenced
// ones the copy's prefix: the svg itself (Mermaid scopes the diagram's style rules by it) and every
// other id, such as the title that aria-labelledby names or a Gantt task's.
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
  // Mermaid's style rules name only the svg itself; other ids could look like colours (#aaa).
  for (const style of svg.querySelectorAll('style')) {
    style.textContent = style.textContent.replace(new RegExp(`#${escapeRegex(root)}(?![\\w-])`, 'g'), `#${names.get(root)}`);
  }
}

module.exports = { escapeRegex, isolateIds, renameCopy };
