'use strict';

function crop(svg) {
  if (svg.__orbitBox) return true;
  const vb = svg.viewBox?.baseVal;
  const w = vb?.width || parseFloat(svg.getAttribute('width')) || 0;
  const h = vb?.height || parseFloat(svg.getAttribute('height')) || 0;
  if (!w || !h) return false;
  svg.__orbitBox = { x: vb?.width ? vb.x : 0, y: vb?.height ? vb.y : 0, w, h };
  return true;
}

function onScreen(el) {
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.bottom > 0 && rect.top < (el.ownerDocument.defaultView?.innerHeight || 0);
}

module.exports = { crop, onScreen };
