'use strict';

const { CROP_PAD } = require('./constants');

// Crops an svg's viewBox to its drawing once; false while it is not laid out yet.
function crop(svg) {
  if (svg.__orbitBox) return true;
  const vb = svg.viewBox?.baseVal;
  let x = 0, y = 0, w = parseFloat(svg.getAttribute('width')) || 0, h = parseFloat(svg.getAttribute('height')) || 0;
  if (vb && vb.width && vb.height) ({ x, y, width: w, height: h } = vb);
  if (!w || !h) return false;
  // Sequence lifelines are drawn far below the last message; they do not count as drawing.
  const lifelines = [...svg.querySelectorAll('line.actor-line')];
  for (const line of lifelines) line.style.display = 'none';
  let bb;
  try { bb = svg.getBBox(); } catch { bb = null; }
  for (const line of lifelines) line.style.removeProperty('display');
  if (!bb || !bb.width || !bb.height) {
    if (!svg.getClientRects?.().length) return false;
    bb = { x, y, width: w, height: h };
  }
  // Mermaid's own box is sometimes a little tight, so the crop may grow past it, but only by a
  // margin: drawing far outside the box is a leftover, not content.
  const slack = 48;
  const x0 = Math.max(x - slack, bb.x - CROP_PAD), y0 = Math.max(y - slack, bb.y - CROP_PAD);
  const x1 = Math.min(x + w + slack, bb.x + bb.width + CROP_PAD), y1 = Math.min(y + h + slack, bb.y + bb.height + CROP_PAD);
  const box = x1 - x0 > 24 && y1 - y0 > 24 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x, y, w, h };
  svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
  svg.__orbitBox = box;
  return true;
}

function innerWidth(div) {
  const cs = getComputedStyle(div);
  return div.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
}

// Whether an element shows within its window's height: not hidden (a background tab has no size) and not scrolled
// past the top or bottom of the window.
function onScreen(element) {
  const rect = element.getBoundingClientRect();
  const height = element.ownerDocument.defaultView?.innerHeight || 0;
  return rect.width > 0 && rect.bottom > 0 && rect.top < height;
}

// What Obsidian 1.14 does to each drawing it shows, done again for a drawing made in place: labels
// of nodes with the class internal-link become note links, and every link gets its target as an
// SVG href as well.
function linkLabels(svg) {
  for (const label of svg.querySelectorAll('[class*="internal-link"] > g.label foreignObject > div')) {
    const text = label.textContent;
    if (!text) continue;
    label.empty();
    label.createEl('a', { cls: 'internal-link', href: text, text });
  }
  for (const link of svg.querySelectorAll('a')) {
    if (link.instanceOf(SVGAElement) && link.href && !link.href.baseVal) link.href.baseVal = link.getAttribute('href');
  }
}

module.exports = { crop, innerWidth, onScreen, linkLabels };
