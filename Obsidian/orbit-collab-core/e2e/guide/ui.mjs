// Node-side helpers that drive an isolated Obsidian (host.mjs) the way a member does, for the guide's shots: real
// mouse and keyboard input through the Chrome DevTools Protocol (trusted events, so Obsidian's own handlers run), the
// window size and theme, opening notes and commands, and putting the window back to a neutral state between shots.
// Targets are the same specs as in a shot ({ selector } or { fn }), resolved by the page helpers in page.mjs.
import { installGuide } from './page.mjs';
import { sleep } from '../lib.mjs';

export const WINDOW = Object.freeze({ width: 1280, height: 800 });
// A target written in a shot: a CSS selector, or a function that gets the page helpers ($) and returns an element.
export const spec = target => typeof target === 'function' ? { fn: target.toString() } : typeof target === 'string' ? { selector: target } : target;
export const describe = target => typeof target === 'string' ? target : typeof target === 'function' ? target.toString().replace(/\s+/g, ' ').slice(0, 160) : target?.describe || JSON.stringify(target);
// A target by its visible text, among the elements a selector finds.
export const byText = (selector, text) => ({ fn: `$ => $.text(${JSON.stringify(selector)}, ${JSON.stringify(text)})`, describe: `${selector} reading “${text}”` });

// The page helpers' installer; the runner's watch mode swaps in a freshly imported page.mjs.
let installer = installGuide;
export function useInstaller(fn) { installer = fn; }
export async function install(host) { await host.eval(installer); }

// The rectangle of a target, or null.
export async function rectOf(host, target, { scroll = true } = {}) {
  await install(host);
  const result = await host.raw(`window.__guide.resolve(${JSON.stringify(spec(target))}, ${JSON.stringify({ scroll })})`);
  return result && !result.error ? result : null;
}
// Waits until a target is visible; throws a message that names what was missing.
export async function waitFor(host, target, { timeout = 15000, label } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const rect = await rectOf(host, target, { scroll: true });
    if (rect) return rect;
    if (Date.now() > end) throw new Error(`${label || 'target'} did not appear: ${describe(target)}`);
    await sleep(300);
  }
}

const BUTTONS = { left: 1, right: 2, middle: 4, none: 0 };
export async function mouse(host, type, x, y, { button = 'left', clickCount = 1, buttons } = {}) {
  await host.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && buttons === undefined ? 'none' : button, buttons: buttons ?? (type === 'mousePressed' ? BUTTONS[button] : 0), clickCount });
}
const center = rect => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
// Moves the pointer onto a target (hover states and tooltips follow), or to a point { x, y }.
export async function hover(host, target, offset = null) {
  const rect = target && Number.isFinite(target.x) && !Number.isFinite(target.width) ? { x: target.x, y: target.y, width: 0, height: 0 } : await waitFor(host, target);
  const point = offset ? { x: rect.x + offset.x, y: rect.y + offset.y } : center(rect);
  await mouse(host, 'mouseMoved', point.x, point.y);
  return point;
}
export async function click(host, target, { button = 'left', offset = null, count = 1, settle = 250 } = {}) {
  const point = await hover(host, target, offset);
  for (let i = 1; i <= count; i++) {
    await mouse(host, 'mousePressed', point.x, point.y, { button, clickCount: i });
    await mouse(host, 'mouseReleased', point.x, point.y, { button, clickCount: i });
  }
  if (settle) await sleep(settle);
  return point;
}
export const rightClick = (host, target, options = {}) => click(host, target, { ...options, button: 'right' });
// A drag with the left button from one point to another in small steps (the whiteboard's handles follow the pointer).
export async function drag(host, from, to, { steps = 12, hold = false } = {}) {
  await mouse(host, 'mouseMoved', from.x, from.y);
  await mouse(host, 'mousePressed', from.x, from.y, { button: 'left' });
  for (let i = 1; i <= steps; i++) {
    await mouse(host, 'mouseMoved', from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps, { button: 'left', buttons: 1 });
    await sleep(16);
  }
  if (!hold) await mouse(host, 'mouseReleased', to.x, to.y, { button: 'left' });
}

const KEYS = {
  Escape: [27, 'Escape'], Enter: [13, 'Enter', '\r'], Tab: [9, 'Tab'], Backspace: [8, 'Backspace'], Delete: [46, 'Delete'], Space: [32, 'Space', ' '],
  ArrowDown: [40, 'ArrowDown'], ArrowUp: [38, 'ArrowUp'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'], Home: [36, 'Home'], End: [35, 'End'],
};
const MODIFIERS = { Alt: 1, Ctrl: 2, Meta: 4, Mod: process.platform === 'darwin' ? 4 : 2, Shift: 8 };
// Presses a key, with modifiers ("Mod+Enter", "Shift+Tab", "Escape" or a single character).
export async function press(host, combo) {
  const parts = combo.split('+'), name = parts.pop(), modifiers = parts.reduce((sum, part) => sum | (MODIFIERS[part] || 0), 0);
  const [keyCode, code, text] = KEYS[name] || [name.toUpperCase().charCodeAt(0), `Key${name.toUpperCase()}`, name];
  const plain = text && !(modifiers & (MODIFIERS.Ctrl | MODIFIERS.Meta));
  await host.cdp.send('Input.dispatchKeyEvent', { type: plain ? 'keyDown' : 'rawKeyDown', key: name.length === 1 ? name : name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers, ...(plain ? { text, unmodifiedText: text } : {}) });
  await host.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
  await sleep(60);
}
// Types text through the real input path into the focused element.
export async function type(host, text, { each = false } = {}) {
  if (!each) { await host.type(text); return; }
  for (const char of text) { await host.type(char); await sleep(40); }
}

export async function command(host, id) {
  const ran = await host.eval(id => window.app.commands.executeCommandById(id), id);
  if (!ran) throw new Error(`command ${id} did not run`);
  await sleep(500);
}

// Opens a note in the main area (reusing a tab that shows it), in Live Preview or Reading view, and focuses it.
export async function openNote(host, path, { mode = 'source', newTab = false, line = null } = {}) {
  const opened = await host.eval(async (path, mode, newTab, line) => {
    const file = window.app.vault.getAbstractFileByPath(path);
    if (!file) return `no note ${path}`;
    const ws = window.app.workspace;
    let leaf = ws.getLeavesOfType('markdown').find(item => item.view.file?.path === path && item.getRoot() === ws.rootSplit);
    if (!leaf) leaf = ws.getLeaf(newTab ? 'tab' : false);
    await leaf.openFile(file, { active: true, state: { mode: mode === 'preview' ? 'preview' : 'source', source: false } });
    await leaf.setViewState({ ...leaf.getViewState(), state: { ...leaf.getViewState().state, mode: mode === 'preview' ? 'preview' : 'source', source: false } });
    ws.setActiveLeaf(leaf, { focus: true });
    await new Promise(resolve => setTimeout(resolve, 400));
    // A view that opened meanwhile (team activity opens once after the first sync) may have taken the focus.
    if (ws.getActiveFile()?.path !== path) { ws.setActiveLeaf(leaf, { focus: true }); await new Promise(resolve => setTimeout(resolve, 300)); }
    if (ws.getActiveFile()?.path !== path) return `${path} did not stay the active note`;
    if (line !== null && leaf.view.editor) { leaf.view.editor.setCursor({ line, ch: 0 }); leaf.view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true); }
    return true;
  }, path, mode, newTab, line);
  if (opened !== true) throw new Error(opened);
  await sleep(600);
}

// The active note's editor: select a passage, put the cursor after a line, read or put back the note's text.
export async function editorSelect(host, text) {
  const ok = await host.eval(text => {
    const editor = window.app.workspace.activeEditor?.editor, at = editor ? editor.getValue().indexOf(text) : -1;
    if (at < 0) return false;
    editor.focus(); editor.setSelection(editor.offsetToPos(at), editor.offsetToPos(at + text.length));
    editor.scrollIntoView({ from: editor.offsetToPos(at), to: editor.offsetToPos(at + text.length) }, true);
    return true;
  }, text);
  if (!ok) throw new Error(`the active note has no “${text}”`);
  await sleep(500);
}
export async function noteText(host, path) {
  return host.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); return file ? window.app.vault.read(file) : null; }, path);
}
// Puts a note back as it was: through its open editor first (an edit not saved yet lives only there), then on disk.
export async function putNoteText(host, path, text) {
  const same = await host.eval(async (path, text) => {
    const file = window.app.vault.getAbstractFileByPath(path);
    if (!file) return false;
    for (const leaf of window.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (view.file?.path !== path || !view.editor) continue;
      if (view.editor.getValue() !== text) view.editor.setValue(text);
      await view.save?.();
    }
    if (await window.app.vault.read(file) !== text) await window.app.vault.modify(file, text);
    return await window.app.vault.read(file) === text;
  }, path, text);
  if (!same) throw new Error(`could not put ${path} back`);
}
// Puts the cursor at the end of the line that holds `text` in the active note, scrolled to the middle of the view.
export async function editorAfter(host, text) {
  const ok = await host.eval(text => {
    const editor = window.app.workspace.activeEditor?.editor;
    if (!editor) return false;
    const lines = editor.getValue().split('\n'), line = lines.findIndex(item => item.includes(text));
    if (line < 0) return false;
    editor.focus(); editor.setCursor({ line, ch: lines[line].length });
    editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
    return true;
  }, text);
  if (!ok) throw new Error(`the active note has no line with “${text}”`);
  await sleep(300);
}
// Orbit Sync of one device, held while a shot types into a note and then puts the note back, so nothing of it is shared.
export async function holdSync(host, held) {
  await host.eval(async held => { const api = window.app.plugins.plugins['orbit-sync']?.api; if (held) await api?.pause(0); else await api?.resume(); return true; }, held);
}

// Closes what a shot opened: menus, suggestion lists, popovers and modal dialogs, and clears the selection, so the next
// shot starts from the plain window.
export async function reset(host) {
  for (let round = 0; round < 6; round++) {
    const open = await host.eval(() => {
      const shown = selector => [...document.querySelectorAll(selector)].filter(el => el.getBoundingClientRect().height > 0);
      return { menus: shown('.menu').length, suggest: shown('.suggestion-container').length, modals: shown('.modal-container').length,
        pops: shown('.orbit-ui-popover, .orbit-decisions-quick, .popover.hover-popover').length };
    });
    if (!open.menus && !open.suggest && !open.modals && !open.pops) break;
    await press(host, 'Escape');
    if (round >= 2) await host.eval(() => {
      for (const button of document.querySelectorAll('.modal-container .modal-close-button, .modal-container .modal-header-button')) button.click();
      for (const el of document.querySelectorAll('.menu, .orbit-ui-popover, .orbit-decisions-quick')) el.remove();
      return true;
    });
    await sleep(250);
  }
  // A comment thread shown in a popover stays until it is closed.
  await host.eval(() => { try { window.app.plugins.plugins['orbit-comments']?.popover?.close?.(); } catch { /* None open. */ } window.getSelection()?.removeAllRanges(); window.__guide?.clear(); return true; });
  await mouse(host, 'mouseMoved', 2, 2);
}

// Obsidian's own interface language (localStorage "language", as its settings write it; "zh" is Simplified Chinese),
// so menus and the status bar read as a Chinese member's do. Reloads the vault window when it changes; the harness's
// CDP connection survives a reload and its notification stub is installed again before the page loads.
export async function useLanguage(host, code = 'zh') {
  const current = await host.eval(() => window.localStorage.getItem('language'));
  if (current === code) return false;
  await host.eval(code => {
    window.localStorage.setItem('language', code);
    try { require('electron').ipcRenderer.sendSync('set-language', code); } catch { /* Menus follow on the next start. */ }
    setTimeout(() => window.location.reload(), 100);
    return true;
  }, code);
  await sleep(2500);
  await host.waitFor(() => Boolean(window.app?.workspace?.layoutReady), [], { timeout: 60000, label: 'layout ready after the language change' });
  return true;
}

// The window's size in CSS pixels (the theme comes from the vault's appearance.json, see vault.mjs).
export async function setWindow(host, { width = WINDOW.width, height = WINDOW.height } = {}) {
  await host.eval((width, height) => {
    const win = require('@electron/remote').getCurrentWindow();
    if (win.isFullScreen?.()) win.setFullScreen(false);
    win.setContentSize(width, height);
    return true;
  }, width, height);
  await sleep(800);
  return host.eval(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, theme: document.body.classList.contains('theme-dark') ? 'dark' : 'light' }));
}
// Obsidian 1.15 shows Settings in a window of its own, and turning community plugins on opens it. While it is open,
// Obsidian's activeWindow is that window, so every dialog and menu would open there, out of the picture. Closes it and
// checks that dialogs open in the vault window again.
export async function mainWindowActive(host) {
  const same = await host.eval(async () => {
    try { window.app.setting?.close?.(); } catch { /* Not open. */ }
    for (let i = 0; i < 20 && window.activeWindow !== window; i++) await new Promise(resolve => setTimeout(resolve, 150));
    return window.activeWindow === window;
  });
  if (!same) throw new Error(`${host.name}: dialogs would not open in the vault window (activeWindow is another window)`);
}
// Which sidebars a shot shows: editor shots close both, so a note has its full width and its comment margin.
export const layout = (host, { left = true, right = false } = {}) => sidebars(host, { leftOpen: left, rightOpen: right });
// The widths of the left and right sidebars in CSS pixels, and whether they are open.
export async function sidebars(host, { left = 300, right = 330, leftOpen = true, rightOpen = true } = {}) {
  await host.eval((left, right, leftOpen, rightOpen) => {
    const ws = window.app.workspace;
    for (const [split, size, open] of [[ws.leftSplit, left, leftOpen], [ws.rightSplit, right, rightOpen]]) {
      if (!split) continue;
      if (open && split.collapsed) split.expand(); else if (!open && !split.collapsed) split.collapse();
      if (open && size) { if (typeof split.setSize === 'function') split.setSize(size); else split.containerEl.style.width = `${size}px`; }
    }
    ws.requestSaveLayout?.();
    return true;
  }, left, right, leftOpen, rightOpen);
  await sleep(400);
}
