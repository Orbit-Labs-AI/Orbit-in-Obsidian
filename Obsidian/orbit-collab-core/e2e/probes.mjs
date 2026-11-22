export function spinnerCensus(selector) {
  const root = document.querySelector(selector);
  if (!root) return null;
  const shown = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden' && Number(getComputedStyle(node).opacity) > 0;
  const name = node => `${node.tagName.toLowerCase()}.${[...node.classList].slice(0, 3).join('.')}`;
  const spinners = [...root.querySelectorAll('.orbit-ui-spinner, .orbit-ui-widget-busy')];
  const visible = spinners.filter(shown);
  return {
    spinners: spinners.length,
    visible: visible.length,
    owned: visible.filter(node => node.closest('[aria-busy="true"]')).length,
    stray: visible.filter(node => !node.closest('[aria-busy="true"]')).map(node => `${name(node)} in ${name(node.parentElement)}`).slice(0, 6),
    busyOwners: root.querySelectorAll('[aria-busy="true"]').length,
  };
}

export function styleFingerprint(selector, targets) {
  const root = document.querySelector(selector);
  if (!root) return null;
  const PROPERTIES = ['height', 'padding-top', 'padding-left', 'border-top-width', 'border-radius', 'background-color', 'color', 'box-shadow', 'font-size', 'font-weight', 'display'];
  return Object.fromEntries(targets.map(target => {
    const node = [...root.querySelectorAll(target)].find(item => item.getClientRects().length);
    if (!node) return [target, null];
    const style = getComputedStyle(node);
    return [target, Object.fromEntries(PROPERTIES.map(name => [name, style.getPropertyValue(name)]))];
  }));
}

export function fingerprintChanges(before, after) {
  const changes = [];
  for (const [target, values] of Object.entries(before || {})) {
    for (const [property, value] of Object.entries(values || {})) {
      const now = after?.[target]?.[property];
      if (now !== undefined && now !== value) changes.push({ target, property, before: value, after: now });
    }
  }
  return changes;
}
