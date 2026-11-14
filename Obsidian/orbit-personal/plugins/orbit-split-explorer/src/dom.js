'use strict';

function addClass(el, ...classes) {
  if (!el) return;
  if (typeof el.addClass === 'function') { el.addClass(...classes); return; }
  el.classList?.add(...classes.filter(Boolean));
}

function removeClass(el, ...classes) {
  if (!el) return;
  if (typeof el.removeClass === 'function') { el.removeClass(...classes); return; }
  el.classList?.remove(...classes.filter(Boolean));
}

function toggleClass(el, cls, force) {
  if (!el) return;
  if (typeof el.toggleClass === 'function') { el.toggleClass(cls, force); return; }
  el.classList?.toggle(cls, force);
}

function hasClass(el, cls) {
  if (!el) return false;
  if (typeof el.hasClass === 'function') return Boolean(el.hasClass(cls));
  return Boolean(el.classList?.contains(cls));
}

function emptyEl(el) {
  if (!el) return;
  if (typeof el.empty === 'function') { el.empty(); return; }
  while (el.firstChild) el.removeChild(el.firstChild);
}

function makeDiv(cls, attr) {
  if (typeof createDiv === 'function') return createDiv({ cls, attr });
  const el = document.createElement('div');
  if (cls) el.className = cls;
  if (attr) for (const [k, v] of Object.entries(attr)) el.setAttribute(k, v);
  return el;
}

module.exports = {
  addClass,
  removeClass,
  toggleClass,
  hasClass,
  emptyEl,
  makeDiv,
};
