// Page-side helpers of the guide's screenshots, installed into an Obsidian window by host.eval(installGuide). The
// function is serialized, so it uses only page globals. It defines window.__guide:
//   $                 small lookup helpers for shot targets (only visible elements count)
//   resolve(spec)     a target spec → { x, y, width, height, radius } in CSS pixels, or { error }
//   draw(steps, clip) draws the step markers: a numbered round badge per step (1, 2, 3 in the order given) and a soft
//                     ring around its target, and returns the final clip rectangle; a badge never covers a target or
//                     another badge, and goes to the first corner or side that is inside the clip and off text and icons
//   (while the markers show, tooltips and notices are hidden, so a passing one never lands in a picture)
//   clear()           removes the markers again
// A target spec is { selector } or { fn } (the source of a function that gets `$` and returns an element, a list of
// elements, a rectangle or null). Coordinates are viewport CSS pixels; the screenshot multiplies them by the device
// pixel ratio, so the markers scale with the picture.
export function installGuide() {
  if (window.__guide?.version === 1) return true;
  const visible = el => {
    if (!el || !el.isConnected || typeof el.getBoundingClientRect !== 'function') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
  };
  const attr = value => `"${String(value).replace(/["\\]/g, '\\$&')}"`;
  const $ = {
    q(selector, root = document) { try { return [...root.querySelectorAll(selector)].find(visible) || null; } catch { return null; } },
    all(selector, root = document) { try { return [...root.querySelectorAll(selector)].filter(visible); } catch { return []; } },
    // The visible element matching `selector` whose text equals `text` (trimmed), else the first that contains it.
    text(selector, text, root = document) {
      const want = String(text).trim(), items = $.all(selector, root);
      return items.find(el => el.textContent.trim() === want) || items.find(el => el.textContent.includes(want)) || null;
    },
    label(label, root = document) { return $.q(`[aria-label=${attr(label)}]`, root); },
    // The content element of the first open view of a type (also views whose element names another type).
    viewEl(type) { const el = window.app.workspace.getLeavesOfType(type).map(leaf => leaf.view?.containerEl).find(visible); return el || null; },
    // Orbit Split View's panes: upper (Obsidian's file explorer), middle and agent.
    pane(name) { return $.viewEl({ upper: 'file-explorer', middle: 'split-explorer-middle', agent: 'split-explorer-agent' }[name] || name); },
    // The top-most open modal (optionally with a class) and the open menu.
    modal(cls) { const all = $.all(`.modal-container .modal${cls ? `.${cls}` : ''}`); return all[all.length - 1] || null; },
    menu() { const all = $.all('.menu'); return all[all.length - 1] || null; },
    menuItem(title) { const menu = $.menu(); return menu ? $.text('.menu-item', title, menu) : null; },
    // A form field or a property row by its visible label: the smallest box that holds the label and its control or
    // value (an Orbit kit field, a setting row, a table row, or the label's parent when that holds more than the label).
    field(label, root = document) {
      const want = String(label).trim();
      const names = $.all('*', root).filter(el => el.children.length === 0 && el.textContent.trim() === want);
      for (const name of names) {
        const term = name.closest('dt');
        if (term) { let value = term.nextElementSibling; const parts = [term]; while (value && value.tagName === 'DD') { parts.push(value); value = value.nextElementSibling; } return $.rect(parts); }
        const box = name.closest('.orbit-ui-field, .setting-item, tr, .orbit-ui-prop, .orbit-board-prop');
        if (box && visible(box)) return box;
        let up = name.parentElement;
        while (up && up !== root && up.textContent.trim() === want) up = up.parentElement;
        if (up && up !== root && visible(up)) return up;
      }
      return null;
    },
    row(path, root = document) { return $.q(`.nav-file-title[data-path=${attr(path)}], .nav-folder-title[data-path=${attr(path)}]`, root); },
    // The rectangle of `text` inside an element (a passage in an editor line), via a DOM range.
    passage(text, root = document) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const index = node.textContent.indexOf(text);
        if (index < 0 || !visible(node.parentElement)) continue;
        const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + text.length);
        const r = range.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      }
      return null;
    },
    textRect(el) { if (!el || !visible(el)) return null; const range = document.createRange(); range.selectNodeContents(el); const r = range.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; },
    rect(...items) {
      const rects = items.flat().filter(Boolean).map(item => item instanceof Element ? item.getBoundingClientRect() : item).filter(r => r && r.width > 0 && r.height > 0);
      if (!rects.length) return null;
      const left = Math.min(...rects.map(r => r.x)), top = Math.min(...rects.map(r => r.y));
      const right = Math.max(...rects.map(r => r.x + r.width)), bottom = Math.max(...rects.map(r => r.y + r.height));
      return { x: left, y: top, width: right - left, height: bottom - top };
    },
  };
  const toRect = (value, scroll) => {
    if (!value) return null;
    if (Array.isArray(value)) { const els = value.filter(Boolean); if (scroll) for (const el of els) if (el instanceof Element) el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return $.rect(els); }
    if (value instanceof Element) {
      if (!visible(value)) return null;
      if (scroll) { const r = value.getBoundingClientRect(); if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) value.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
      const r = value.getBoundingClientRect(), radius = parseFloat(getComputedStyle(value).borderTopLeftRadius) || 0;
      return { x: r.x, y: r.y, width: r.width, height: r.height, radius };
    }
    if (typeof value === 'object' && Number.isFinite(value.x) && Number.isFinite(value.width)) return { x: value.x, y: value.y, width: value.width, height: value.height, radius: value.radius || 0 };
    return null;
  };
  function resolve(spec, { scroll = true } = {}) {
    try {
      let value;
      if (spec.selector) value = $.q(spec.selector);
      else if (spec.fn) value = (0, eval)(`(${spec.fn})`)($);
      const rect = toRect(value, scroll);
      if (!rect) return { error: 'not found or not visible' };
      const clipped = { x: Math.max(0, rect.x), y: Math.max(0, rect.y) };
      clipped.width = Math.min(innerWidth, rect.x + rect.width) - clipped.x; clipped.height = Math.min(innerHeight, rect.y + rect.height) - clipped.y;
      if (clipped.width < 2 || clipped.height < 2) return { error: 'outside the window' };
      return { ...clipped, radius: rect.radius || 0 };
    } catch (error) { return { error: String(error?.message || error) }; }
  }

  // The marker colour: a deep orange that reads on light and dark backgrounds (white digits at about 4.3:1), with a
  // white edge and a shadow that separate the badge from whatever lies under it.
  const STYLE = `.orbit-guide-overlay{position:fixed;inset:0;pointer-events:none;z-index:2147483647;--orbit-guide:#d9480f;--orbit-guide-soft:rgba(217,72,15,.22)}
.orbit-guide-ring{position:absolute;box-sizing:border-box;border:2px solid var(--orbit-guide);box-shadow:0 0 0 3px var(--orbit-guide-soft)}
.orbit-guide-badge{position:absolute;box-sizing:border-box;width:22px;height:22px;border-radius:50%;background:var(--orbit-guide);color:#fff;border:2px solid #fff;
  box-shadow:0 1px 3px rgba(0,0,0,.45),0 0 0 1px rgba(0,0,0,.12);font:700 12px/18px var(--font-interface,-apple-system,"PingFang SC",system-ui,sans-serif);text-align:center;
  font-variant-numeric:tabular-nums;letter-spacing:0}
body.orbit-guide-capturing .tooltip,body.orbit-guide-capturing .notice-container{display:none!important}`;
  const R = 11, RING = 3, GAP = 3;
  const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const grow = (r, n) => ({ x: r.x - n, y: r.y - n, width: r.width + 2 * n, height: r.height + 2 * n });
  const inside = (outer, r) => r.x >= outer.x && r.y >= outer.y && r.x + r.width <= outer.x + outer.width && r.y + r.height <= outer.y + outer.height;
  // Distance from a point to a rectangle (0 inside it).
  const distance = (cx, cy, r) => Math.hypot(Math.max(r.x - cx, 0, cx - (r.x + r.width)), Math.max(r.y - cy, 0, cy - (r.y + r.height)));
  // Badge centres around a target, in the order they are tried: the corners first (top-left reads as "this one"), then
  // the sides; `inside` places in the target's own corners, for a region that fills the picture.
  const spots = (t, where) => {
    const o = R * 0.78 + RING, s = R + RING + GAP;
    const all = {
      'top-left': [t.x - o, t.y - o], 'top-right': [t.x + t.width + o, t.y - o], left: [t.x - s, t.y + t.height / 2], right: [t.x + t.width + s, t.y + t.height / 2],
      top: [t.x + t.width / 2, t.y - s], bottom: [t.x + t.width / 2, t.y + t.height + s], 'bottom-left': [t.x - o, t.y + t.height + o], 'bottom-right': [t.x + t.width + o, t.y + t.height + o],
      'inside-top-left': [t.x + R + 6, t.y + R + 6], 'inside-top-right': [t.x + t.width - R - 6, t.y + R + 6], 'inside-bottom-right': [t.x + t.width - R - 6, t.y + t.height - R - 6], 'inside-bottom-left': [t.x + R + 6, t.y + t.height - R - 6],
    };
    const outside = ['top-left', 'top-right', 'left', 'right', 'top', 'bottom', 'bottom-left', 'bottom-right'], within = ['inside-top-right', 'inside-top-left', 'inside-bottom-right', 'inside-bottom-left'];
    const order = where ? [where] : [...outside, ...within];
    return order.map(name => ({ name, cx: all[name][0], cy: all[name][1] }));
  };
  // What a badge should not cover besides the targets: visible text and icons near the picture, each only where it is
  // on top (text under a dialog's backdrop does not count).
  function busyRects(area) {
    const rects = [], near = grow(area, 2 * R);
    const onTop = (el, r) => { const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return Boolean(hit) && (hit === el || el.contains(hit) || hit.contains(el)); };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && rects.length < 3000; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || !el || el.closest('.orbit-guide-overlay, style, script')) continue;
      const range = document.createRange(); range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0 && overlap(r, near) && onTop(el, r)) rects.push({ x: r.x, y: r.y, width: r.width, height: r.height });
    }
    for (const el of document.querySelectorAll('svg, img, input, textarea, select')) {
      if (el.closest('.orbit-guide-overlay') || !visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (overlap(r, near) && onTop(el, r)) rects.push({ x: r.x, y: r.y, width: r.width, height: r.height });
    }
    return rects;
  }
  function place(steps, clip) {
    const placed = [], busy = busyRects(clip);
    for (const [index, step] of steps.entries()) {
      // Other targets the badge must not cover; one that contains this step's target (a row around its chip) is a
      // region the badge may sit on.
      const holds = (outer, inner) => outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;
      const others = steps.filter((_, i) => i !== index).map(item => item.rect).filter(r => !holds(r, step.rect));
      const fits = (spot, area, { inside: within, quiet }) => {
        const box = { x: spot.cx - R, y: spot.cy - R, width: 2 * R, height: 2 * R };
        if (!inside(grow(area, -2), box)) return false;
        if (!within && distance(spot.cx, spot.cy, step.rect) < R + 1) return false;
        if (others.some(r => distance(spot.cx, spot.cy, r) < R + 1)) return false;
        if (quiet && busy.some(r => overlap(grow(box, 1), r))) return false;
        // Badges may touch (their white edges keep them apart) but never overlap.
        return placed.every(p => Math.hypot(p.cx - spot.cx, p.cy - spot.cy) >= 2 * R + 1);
      };
      let chosen = null;
      // Inside the clip and off text and icons first; then off them just outside the clip (the clip grows to hold the
      // badge); over text only when nothing else fits.
      const viewport = { x: 0, y: 0, width: innerWidth, height: innerHeight };
      for (const [area, quiet] of [[clip, true], [viewport, true], [clip, false], [viewport, false]]) {
        for (const spot of spots(step.rect, step.badge)) if (fits(spot, area, { inside: spot.name.startsWith('inside'), quiet })) { chosen = spot; break; }
        if (chosen) break;
      }
      if (!chosen) return { error: `step ${index + 1}: no room for its badge` };
      placed.push({ ...chosen, n: index + 1 });
    }
    return { placed };
  }
  function draw(steps, clip, { pad = 10 } = {}) {
    clear();
    document.body.classList.add('orbit-guide-capturing');
    const root = document.createElement('div'); root.className = 'orbit-guide-overlay';
    const style = document.createElement('style'); style.textContent = STYLE; root.appendChild(style);
    const area = clip ? grow(clip, pad) : null;
    const viewport = { x: 0, y: 0, width: innerWidth, height: innerHeight };
    const box = area ? { x: Math.max(0, area.x), y: Math.max(0, area.y), width: Math.min(innerWidth, area.x + area.width) - Math.max(0, area.x), height: Math.min(innerHeight, area.y + area.height) - Math.max(0, area.y) } : viewport;
    const result = place(steps, box);
    if (result.error) return { error: result.error };
    let final = box;
    for (const [index, step] of steps.entries()) {
      // The ring sits RING px around the target, inside the picture.
      let ring = grow(step.rect, RING);
      const limit = grow(viewport, -1);
      ring = { x: Math.max(limit.x, ring.x), y: Math.max(limit.y, ring.y), width: Math.min(limit.x + limit.width, ring.x + ring.width) - Math.max(limit.x, ring.x), height: Math.min(limit.y + limit.height, ring.y + ring.height) - Math.max(limit.y, ring.y) };
      const el = document.createElement('div'); el.className = 'orbit-guide-ring';
      Object.assign(el.style, { left: `${ring.x}px`, top: `${ring.y}px`, width: `${ring.width}px`, height: `${ring.height}px`, borderRadius: `${Math.min(14, (step.rect.radius || 4) + RING)}px` });
      root.appendChild(el);
      const spot = result.placed[index], badge = document.createElement('div');
      badge.className = 'orbit-guide-badge'; badge.textContent = String(index + 1);
      Object.assign(badge.style, { left: `${spot.cx - R}px`, top: `${spot.cy - R}px` });
      root.appendChild(badge);
      final = $.rect(final, grow(ring, 4), { x: spot.cx - R - 4, y: spot.cy - R - 4, width: 2 * R + 8, height: 2 * R + 8 });
    }
    document.body.appendChild(root);
    // Whole CSS pixels, inside the window.
    const left = Math.max(0, Math.floor(final.x)), top = Math.max(0, Math.floor(final.y));
    const right = Math.min(innerWidth, Math.ceil(final.x + final.width)), bottom = Math.min(innerHeight, Math.ceil(final.y + final.height));
    return { clip: { x: left, y: top, width: right - left, height: bottom - top }, placed: result.placed.map(p => p.name), dpr: window.devicePixelRatio };
  }
  function clear() {
    for (const el of document.querySelectorAll('.orbit-guide-overlay')) el.remove();
    document.body.classList.remove('orbit-guide-capturing');
    return true;
  }
  window.__guide = { version: 1, $, resolve, draw, clear };
  return true;
}
