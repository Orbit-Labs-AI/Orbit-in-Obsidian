// Takes one annotated screenshot: finds every step's target in the Obsidian window, draws the numbered badges and
// rings (page.mjs), captures the shot's region at the window's device pixel ratio, removes the markers and writes the
// PNG. A target that cannot be found stops the shot with a message naming the shot and the step, so a changed surface
// never yields a picture with a marker in the wrong place.
import { writeFile } from 'node:fs/promises';
import { install, rectOf, describe, spec, hover } from './ui.mjs';
import { sleep } from '../lib.mjs';

// Width and height of a PNG from its IHDR chunk.
export function pngSize(buffer) { return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }; }

// Grows a rectangle by one number on every side, or by { top, right, bottom, left } (a missing side stays).
const grow = (r, e) => {
  const side = name => typeof e === 'number' ? e : Number(e?.[name]) || 0;
  return { x: r.x - side('left'), y: r.y - side('top'), width: r.width + side('left') + side('right'), height: r.height + side('top') + side('bottom') };
};

// The region of a shot: `clip` is a target (selector or function), 'window', a fixed { x, y, width, height }, or
// { target, extend } where extend adds CSS pixels on each side ({ top, right, bottom, left } or one number). Without a
// clip the steps' own union is the region.
async function region(host, shot, steps) {
  const clip = shot.clip;
  if (clip === 'window') return host.eval(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight }));
  if (clip && Number.isFinite(clip.x) && Number.isFinite(clip.width)) return clip;
  // { extend } alone grows the steps' own union.
  const target = clip && typeof clip === 'object' && !Array.isArray(clip) && !clip.fn && !clip.selector ? clip.target : clip;
  let rect;
  if (target) {
    rect = await rectOf(host, target, { scroll: false });
    if (!rect) throw new Error(`shot ${shot.id}: its region was not found: ${describe(target)}`);
  } else {
    const xs = steps.map(s => s.rect);
    const left = Math.min(...xs.map(r => r.x)), top = Math.min(...xs.map(r => r.y));
    rect = { x: left, y: top, width: Math.max(...xs.map(r => r.x + r.width)) - left, height: Math.max(...xs.map(r => r.y + r.height)) - top };
  }
  return clip?.extend !== undefined ? grow(rect, clip.extend) : rect;
}

// A shot's `hide` lists selectors of things that are not what the picture teaches (Obsidian's floating status bar over
// the end of a short note, a passing notice); they are taken out only while the picture is taken. `blank` lists
// selectors of things that would show at the picture's edge without belonging to it (the ribbon beside a view, the
// empty tab beside the sidebar); they turn transparent while the picture is taken, so nothing moves. `alone: true`
// shows a dialog by itself: the rest of the window turns transparent, so the margin around the dialog shows its plain
// backdrop instead of half-cut text from the note behind it.
const ALONE = 'body > :not(.modal-container):not(.orbit-guide-overlay) { opacity: 0 !important; }';
const addStyle = css => `(() => { const style = document.createElement('style'); style.className = 'orbit-guide-hide';
  style.textContent = ${JSON.stringify(css)}; document.head.appendChild(style); return true; })()`;

export async function capture(host, shot, file) {
  await install(host);
  const css = [shot.hide?.length ? `${shot.hide.join(', ')} { display: none !important; }` : '',
    shot.blank?.length ? `${shot.blank.join(', ')} { opacity: 0 !important; }` : '', shot.alone ? ALONE : ''].filter(Boolean).join('\n');
  if (css) await host.raw(addStyle(css));
  try { return await take(host, shot, file); }
  finally { if (css) await host.raw(`(() => { for (const el of document.querySelectorAll('style.orbit-guide-hide')) el.remove(); return true; })()`).catch(() => {}); }
}

// Every step's target where it is now: [{ rect, badge }]. Throws, naming the shot and the step, when one is missing.
async function measure(host, shot, scroll) {
  const resolved = [];
  for (const [index, step] of shot.steps.entries()) {
    const rect = await rectOf(host, step.target, { scroll });
    if (!rect) throw new Error(`shot ${shot.id}, step ${index + 1} (${step.text}): target not found: ${describe(step.target)}`);
    resolved.push({ rect, badge: step.badge || null });
  }
  return resolved;
}
const same = (a, b) => a.length === b.length && a.every((item, i) => ['x', 'y', 'width', 'height'].every(key => Math.abs(item.rect[key] - b[i].rect[key]) < 1));
const frames = host => host.raw('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(true), 60))))');

// Measures until the targets hold still (a view that is still rendering moves them), draws the markers, takes the
// picture, and checks that nothing moved meanwhile; a picture whose markers no longer sit on their targets is retaken.
// A shot's `pointer` is a target the pointer rests on while the picture is taken (a row whose actions show only on
// hover): the pointer is put there before each attempt, since a redraw or a real pointer passing over the window ends
// the hover, and a target missing then only fails the shot after the last attempt.
async function take(host, shot, file) {
  let failure = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (shot.pointer) { await hover(host, shot.pointer); await sleep(300); }
    let resolved;
    try {
      resolved = await measure(host, shot, true);
      for (let i = 0; i < 10; i++) {
        await sleep(200);
        const now = await measure(host, shot, false);
        if (same(resolved, now)) break;
        resolved = now;
      }
    } catch (error) {
      if (!shot.pointer) throw error;
      failure = error; continue;
    }
    const clip = await region(host, shot, resolved);
    const drawn = await host.raw(`window.__guide.draw(${JSON.stringify(resolved)}, ${JSON.stringify(clip)}, ${JSON.stringify({ pad: shot.pad ?? 6 })})`);
    if (!drawn || drawn.error) throw new Error(`shot ${shot.id}: ${drawn?.error || 'the markers could not be drawn'}`);
    let buffer;
    try {
      await frames(host);
      const { data } = await host.cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...drawn.clip, scale: 1 }, captureBeyondViewport: false }, 20000);
      buffer = Buffer.from(data, 'base64');
    } finally {
      await host.raw('window.__guide.clear()').catch(() => {});
    }
    // A target that moved or went away while the picture was taken: the markers may be off, so take it again.
    let after = null;
    try { after = await measure(host, shot, false); } catch (error) { failure = error; }
    if (!after || !same(resolved, after)) continue;
    await writeFile(file, buffer);
    return { ...pngSize(buffer), bytes: buffer.length, dpr: drawn.dpr, clip: drawn.clip, badges: drawn.placed };
  }
  throw failure || new Error(`shot ${shot.id}: its targets kept moving while the picture was taken`);
}
export { spec };
