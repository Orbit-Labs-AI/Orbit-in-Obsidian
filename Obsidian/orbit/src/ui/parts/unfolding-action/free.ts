const TAKEN = "a[href], button, input, select, textarea, [role='button'], [role='link'], [role='switch'], [tabindex='0'], svg, img, canvas, video, iframe";
const STEP_PX = 8;

/** What can be seen around an element: every place that cuts off, and the dialog or view whose width counts. */
function seenAround(element: HTMLElement) {
  const win = element.ownerDocument.defaultView!, seen = { left: 0, right: win.innerWidth };
  for (let up = element.parentElement; up; up = up.parentElement) {
    const { overflowX, containerName } = win.getComputedStyle(up);
    if (overflowX === "visible" && !containerName.includes("orbit")) continue;
    const { left, right } = up.getBoundingClientRect();
    seen.left = Math.max(seen.left, left);
    seen.right = Math.min(seen.right, right);
  }
  return seen;
}

/** Whether words of this width can lie beside a control, or beside a group of them, on free ground: not cut off, and over no other control, picture or word. */
export function freeBeside(control: HTMLElement, width: number, side: "start" | "end"): boolean {
  const at = control.getBoundingClientRect(), seen = seenAround(control), view = control.ownerDocument;
  const left = side === "end" ? at.right : at.left - width, right = left + width, top = at.top + 2, bottom = at.bottom - 2;
  if (left < seen.left || right > seen.right) return false;
  const text = view.createRange(), says = (node: Node) => {
    if (node.nodeType !== node.TEXT_NODE) return false;
    text.selectNodeContents(node);
    return [...text.getClientRects()].some(rect => rect.width > 0 && rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top);
  };
  const looked = new Set<Element>(), rows = Math.max(2, Math.ceil((bottom - top) / STEP_PX));
  for (let row = 0; row <= rows; row += 1) for (let x = left + 1; x < right; x += STEP_PX) {
    const there = view.elementFromPoint(x, top + (bottom - top) * row / rows);
    if (!there || looked.has(there)) continue;
    looked.add(there);
    const taken = there.closest(TAKEN);
    if (taken && !taken.contains(control) && !control.contains(taken) || !control.contains(there) && [...there.childNodes].some(says)) return false;
  }
  return true;
}
