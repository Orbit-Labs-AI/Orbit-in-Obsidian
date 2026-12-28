const CONTROLS = "a[href], button, input, select, textarea, [role='button'], [role='link'], [role='switch'], [tabindex='0']";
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

/** Whether words of this width can lie beside a control, or beside a group of them, without being cut off and without covering another one. */
export function freeBeside(control: HTMLElement, width: number, side: "start" | "end"): boolean {
  const at = control.getBoundingClientRect(), seen = seenAround(control);
  const left = side === "end" ? at.right : at.left - width, right = left + width;
  if (left < seen.left || right > seen.right) return false;
  for (const y of [at.top + 2, at.top + at.height / 2, at.bottom - 2]) for (let x = left + 1; x < right; x += STEP_PX) {
    const there = control.ownerDocument.elementFromPoint(x, y)?.closest(CONTROLS);
    if (there && !there.contains(control) && !control.contains(there)) return false;
  }
  return true;
}
