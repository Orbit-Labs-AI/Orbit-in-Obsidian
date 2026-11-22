"use strict";
function rectOf(anchor) {
  try {
    const target = typeof anchor === "function" ? anchor() : anchor;
    if (target?.isConnected === false) return null;
    const rect = target?.getBoundingClientRect ? target.getBoundingClientRect() : target;
    return rect && [rect.left, rect.right, rect.top, rect.bottom].every(Number.isFinite) && rect.right > rect.left && rect.bottom > rect.top ? rect : null;
  } catch { return null; }
}
function moveNode(parent, node, before = null) {
  if (!parent || !node) return node;
  try {
    if (typeof parent.moveBefore === "function" && node.isConnected && parent.isConnected && node.ownerDocument === parent.ownerDocument) { parent.moveBefore(node, before); return node; }
  } catch {}
  if (before && typeof parent.insertBefore === "function") parent.insertBefore(node, before); else parent.appendChild(node);
  return node;
}
function reveal(el) {
  for (let node = el?.parentNode; node; node = node.parentNode) if (node.tagName === "DETAILS" && !node.open) node.open = true;
}
module.exports = { rectOf, moveNode, reveal };
