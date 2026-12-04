import { waitSynced, writeNote, pluginRequest, sleep, pollUntil, runCommand, clickElement } from '../lib.mjs';

const NOTE = '产品与研发/评论测试/结构评论.md';
const FRONT = ['---', 'added: 2026-12-01', 'updated: 2026-12-01', 'Author:', '  - maint', 'Owner: maint', 'Agent: []', 'Reviewer:', '  - maint', 'Types: []', '---', ''];
const BODY = [...FRONT, '# 结构', '开头的一段话。', '', '## 安装', '- 第一步', '- 第二步', '  - 子步骤', '', '```sh', 'npm install', 'npm test', '```', '', '$$', 'a^2 + b^2 = c^2', '$$', '', '| 列一 | 列二 |', '| --- | --- |', '| 甲 | 乙 |', '', '结尾的一段话，用于跨段选择。', ''].join('\n');
const KEY_CODES = { ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Enter: 13, Escape: 27, Tab: 9 };
const press = async (host, key, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await host.cdp.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: KEY_CODES[key] || 0, modifiers }); };
const request = (host, body) => pluginRequest(host, 'orbit-identity', body);

function modeState() {
  const box = document.querySelector('.orbit-comments-structure-box'), sink = document.querySelector('.orbit-comments-structure-sink');
  const label = document.querySelector('.orbit-comments-structure-label');
  return { active: Boolean(box), shown: Boolean(box && !box.hidden && box.getBoundingClientRect().height > 0), tag: label && !label.hidden ? label.textContent || label.querySelector('[title]')?.getAttribute('title') || '' : '', status: sink?.querySelector('[role="status"]')?.textContent || '',
    focused: document.activeElement === sink, role: sink?.getAttribute('role') || '', name: sink?.getAttribute('aria-label') || '' };
}

function labelClash(path) {
  const label = document.querySelector('.orbit-comments-structure-label');
  if (!label || label.hidden || !label.getClientRects().length) return { shown: false };
  const rect = label.getBoundingClientRect();
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path && item.view === window.app.workspace.activeLeaf?.view);
  const root = leaf?.view.containerEl.querySelector('.cm-sizer, .markdown-preview-sizer');
  const texts = [];
  const walker = document.createTreeWalker(root || document.body, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim() || node.parentElement?.closest('.orbit-comments-margin, .orbit-comments-structure-label')) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    for (const box of range.getClientRects()) if (box.width > 0) texts.push(box);
  }
  const clash = texts.filter(box => rect.left < box.right - 1 && box.left < rect.right - 1 && rect.top < box.bottom - 1 && box.top < rect.bottom - 1);
  return { shown: true, text: label.textContent.trim(), rect: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)], texts: texts.length, clash: clash.length };
}

async function marksState(path, id) {
  const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path && item.view.getMode() === 'preview');
  const root = leaf?.view.previewMode.containerEl;
  if (!root) return { error: 'no reading view' };
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
  const sections = [...root.querySelectorAll('.markdown-preview-sizer > div')].filter(el => el.getClientRects().length && (el.textContent.trim() || el.querySelector('pre, .math, table, img')));
  const first = sections.findIndex(el => el.textContent.includes('开头的一段话')), last = sections.findIndex(el => el.textContent.includes('结尾的一段话'));
  const covered = [];
  let underlines = 0, bars = 0;
  for (const el of sections.slice(first, last + 1)) {
    el.scrollIntoView({ block: 'center' });
    for (let i = 0; i < 4; i++) await frame();
    await new Promise(resolve => setTimeout(resolve, 60));
    const box = el.getBoundingClientRect();
    const marks = [...document.querySelectorAll('.orbit-comment-reading-marks .orbit-comment-reading-line')].filter(line => line.dataset.orbitTopics === id && line.isConnected)
      .map(line => ({ block: line.classList.contains('is-block'), rect: line.getBoundingClientRect() }));
    const mine = marks.filter(mark => mark.block ? mark.rect.bottom > box.top + 1 && mark.rect.top < box.bottom - 1 : mark.rect.top >= box.top - 2 && mark.rect.top <= box.bottom + 8 && mark.rect.left < box.right && mark.rect.right > box.left);
    underlines += mine.filter(mark => !mark.block).length; bars += mine.filter(mark => mark.block).length;
    covered.push({ text: el.textContent.trim().slice(0, 10), kind: el.querySelector('pre') ? 'code' : el.querySelector('.math') ? 'math' : el.querySelector('table') ? 'table' : el.querySelector('h1, h2, h3') ? 'heading' : 'text', hit: mine.length > 0, bar: mine.some(mark => mark.block) });
  }
  return { underlines, bars, first, last, covered };
}

async function open(host, path, mode) {
  return host.eval(async (path, mode) => {
    const leaf = window.app.workspace.getLeaf('tab');
    await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { active: true, state: { mode } });
    window.app.workspace.setActiveLeaf(leaf, { focus: true });
    return true;
  }, path, mode);
}

export default {
  name: 'comments-structures', fixture: 'teamhub', devices: ['maint'], timeout: 300000,
  title: 'Structure selection mode by keyboard: the hotkey command outlines the structure at the cursor, arrows walk siblings and parents, Shift takes neighbours, Enter comments on the code block as a structure that the editor draws as a box; a Reading view selection across a formula and a table becomes one comment',
  async run(ctx) {
    const maint = ctx.hosts.maint;
    await waitSynced(maint);
    await writeNote(maint, NOTE, BODY);
    await maint.eval(async () => { await window.app.plugins.plugins['orbit-identity'].api.request({ operation: 'workspace.scan' }); return true; });
    await open(maint, NOTE, 'source'); await sleep(800);
    await maint.eval(path => { const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path); const editor = leaf.view.editor; const line = editor.getValue().split('\n').indexOf('- 第一步'); editor.setCursor({ line, ch: 2 }); editor.focus(); return line; }, NOTE);
    await runCommand(maint, 'orbit-comments:comment-structure'); await sleep(300);
    const start = await maint.eval(modeState);
    ctx.check('the command starts structure selection with the structure at the cursor outlined, focus on a named application element and its description announced', start.active && start.shown && start.focused && start.role === 'application' && start.name.length > 10 && /列表/.test(start.status), start);
    const label = await maint.eval(labelClash, NOTE);
    ctx.check('the label of the outlined structure, shown where the margin has room for it, covers no text', !label.shown || (label.clash === 0 && label.texts > 0), label);
    await ctx.shot(maint, 'comments-structure-mode-light');
    await press(maint, 'ArrowLeft'); await sleep(120);
    const parent = await maint.eval(modeState);
    ctx.check('ArrowLeft walks to the parent structure', parent.status !== start.status && /章节|列表/.test(parent.status), parent);
    let found = null;
    for (let step = 0; step < 6 && !found; step++) { await press(maint, 'ArrowDown'); await sleep(120); const state = await maint.eval(modeState); if (/代码块/.test(state.status)) found = state; }
    ctx.check('ArrowDown walks structure by structure to the code block', Boolean(found), found);
    await press(maint, 'ArrowDown', 8); await sleep(120);
    const extended = await maint.eval(modeState);
    ctx.check('Shift with an arrow takes the neighbouring structure too', /2 个结构/.test(extended.status), extended);
    await press(maint, 'ArrowUp'); await sleep(120);
    let back = await maint.eval(modeState);
    if (!/代码块/.test(back.status)) { for (let step = 0; step < 6 && !/代码块/.test(back.status); step++) { await press(maint, 'ArrowDown'); await sleep(100); back = await maint.eval(modeState); } }
    await maint.eval(() => { document.body.classList.replace('theme-light', 'theme-dark') || document.body.classList.add('theme-dark'); return true; }); await sleep(200);
    await ctx.shot(maint, 'comments-structure-mode-dark');
    await maint.eval(() => { document.body.classList.replace('theme-dark', 'theme-light'); return true; });
    await press(maint, 'Enter'); await sleep(900);
    const composer = await maint.eval(() => { const editor = document.querySelector('.orbit-comments-note.is-draft .cm-content, .orbit-comments-popover .cm-content'); editor?.focus?.(); return Boolean(editor); });
    const composing = await maint.eval(modeState);
    ctx.check('Enter opens a composer for the chosen structure and the frame stays until the comment is sent or cancelled', composer && composing.active && composing.shown, { composer, composing });
    const beforeType = await maint.eval(() => [...document.querySelectorAll('.modal-container .modal')].map(el => (el.className + ' :: ' + el.textContent).slice(0, 160)));
    ctx.note('modals before typing: ' + JSON.stringify(beforeType));
    await maint.type('请固定依赖版本。'); await sleep(200);
    await press(maint, 'Tab'); await sleep(150);
    const tabbed = await maint.eval(() => { const editor = document.querySelector('.orbit-comments-note.is-draft .cm-content, .orbit-comments-popover .cm-content'); const active = document.activeElement; return { left: Boolean(editor) && !editor.contains(active), onControl: active?.tagName || '', text: editor?.textContent || '' }; });
    ctx.check('Tab moves focus out of the comment editor instead of writing a tab (qa-12)', tabbed.left && !tabbed.text.includes('\t'), tabbed);
    await clickElement(maint, '.orbit-comments-note.is-draft [data-action="send"], .orbit-comments-popover [data-action="send"]');
    const posted = await pollUntil(async () => { const result = await request(maint, { operation: 'comment.threads', path: NOTE }); return result.ok && result.value.threads.find(thread => thread.comments[0].body === '请固定依赖版本。') || null; }, { tries: 10, waitMs: 700 });
    const postEvidence = posted ? posted.anchor : await maint.eval(() => ({ errors: [...document.querySelectorAll('.orbit-comments-note.is-draft .orbit-discussion-error, .orbit-comments-popover .orbit-discussion-error')].map(el => (el.hidden ? 'hidden:' : '') + el.textContent), notices: [...document.querySelectorAll('.notice')].map(el => el.textContent).slice(-3), drafts: document.querySelectorAll('.orbit-comments-note.is-draft').length, modal: [...document.querySelectorAll('.modal-container .modal')].map(el => (el.className + ' :: ' + el.textContent).slice(0, 240)), hit: (() => { const send = [...document.querySelectorAll('.orbit-comments-note.is-draft [data-action="send"]')].find(el => el.getClientRects().length); if (!send) return 'no send button'; const r = send.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const chain = []; for (let el = top; el && chain.length < 6; el = el.parentElement) chain.push(el.tagName + '.' + String(el.className).split(' ').slice(0, 2).join('.')); return { rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], chain, disabled: send.disabled, busy: send.getAttribute('aria-busy') }; })(), popovers: document.querySelectorAll('.orbit-comments-popover').length, sent: [...document.querySelectorAll('.orbit-comments-sent')].map(el => (el.hidden ? 'hidden:' : '') + el.textContent.slice(0, 30)) }));
    ctx.check('the comment is anchored to the code block as a structure', Boolean(posted) && posted.anchor.mode === 'structure' && posted.anchor.block === 'code' && posted.anchor.quote.includes('npm install'), postEvidence);
    const ended = await pollUntil(async () => !(await maint.eval(modeState)).active || null, { tries: 10, waitMs: 300 });
    ctx.check('sending the comment ends the structure selection', Boolean(ended), await maint.eval(modeState));
    const boxed = await pollUntil(async () => { const lines = await maint.eval(() => document.querySelectorAll('.orbit-comment-structure-line').length); return lines >= 4 ? lines : null; }, { tries: 8, waitMs: 500 });
    ctx.check('the editor draws the commented structure as an outlined box, line by line', Boolean(boxed), { lines: boxed });
    await runCommand(maint, 'orbit-comments:comment-structure'); await sleep(200);
    await press(maint, 'Escape'); await sleep(150);
    ctx.check('Escape leaves structure selection and removes the outline', !(await maint.eval(modeState)).active, await maint.eval(modeState));

    await open(maint, NOTE, 'preview'); await sleep(1200);
    const selected = await maint.eval(path => {
      const leaf = window.app.workspace.getLeavesOfType('markdown').find(item => item.view?.file?.path === path && item.view.getMode() === 'preview');
      const root = leaf?.view.previewMode.containerEl; if (!root) return null;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let first = null, last = null, node;
      while ((node = walker.nextNode())) { if (!first && node.textContent.includes('开头的一段话')) first = node; if (node.textContent.includes('结尾的一段话')) last = node; }
      if (!first || !last) return null;
      const range = document.createRange(); range.setStart(first, 2); range.setEnd(last, 4);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      return true;
    }, NOTE);
    await sleep(500);
    const toolbar = await maint.eval(() => { const button = [...document.querySelectorAll('.orbit-comment-selection')].find(item => !item.hidden && item.getClientRects().length); return button ? { refused: button.classList.contains('is-refused'), text: button.textContent.trim() } : null; });
    ctx.check('a Reading view selection across a formula and a table offers the comment action instead of refusing it', Boolean(selected) && Boolean(toolbar) && !toolbar.refused, { selected, toolbar });
    if (toolbar && !toolbar.refused) {
      await clickElement(maint, '.orbit-comment-selection:not(.is-extra)'); await sleep(900);
      await maint.eval(() => { document.querySelector('.orbit-comments-note.is-draft .cm-content, .orbit-comments-popover .cm-content')?.focus?.(); return true; });
      await maint.type('跨段落的阅读视图评论。'); await sleep(200);
      await clickElement(maint, '.orbit-comments-note.is-draft [data-action="send"], .orbit-comments-popover [data-action="send"]');
      const across = await pollUntil(async () => { const result = await request(maint, { operation: 'comment.threads', path: NOTE }); return result.ok && result.value.threads.find(thread => thread.comments[0].body === '跨段落的阅读视图评论。') || null; }, { tries: 10, waitMs: 700 });
      ctx.check('the Reading view comment spans the blocks between its two ends', Boolean(across) && across.anchor.quote.includes('a^2') && across.anchor.quote.includes('| 甲 |'), across ? { startLine: across.anchor.startLine, endLine: across.anchor.endLine, quote: across.anchor.quote.slice(0, 80) } : 'not posted');
      await maint.eval(() => { window.getSelection()?.removeAllRanges(); document.dispatchEvent(new Event('selectionchange')); return true; });
      for (let i = 0; i < 3; i++) await maint.key('Escape', 'Escape', 27);
      await sleep(300);
      const marked = await pollUntil(async () => { const state = await maint.eval(marksState, NOTE, across?.id || ''); return state.covered?.length && state.covered.every(item => item.hit) ? state : null; }, { tries: 10, waitMs: 500 });
      ctx.check('Reading view marks every rendered section of the passage: text with an underline, the code block and the formula with a block mark of the same color', Boolean(marked) && marked.underlines >= 2 && marked.covered.filter(item => item.kind === 'code' || item.kind === 'math').length >= 2 && marked.covered.filter(item => item.kind === 'code' || item.kind === 'math').every(item => item.bar), marked || await maint.eval(marksState, NOTE, across?.id || ''));
      await ctx.shot(maint, 'comments-reading-marks-light');
      await maint.eval(() => { document.body.classList.replace('theme-light', 'theme-dark') || document.body.classList.add('theme-dark'); return true; }); await sleep(300);
      await ctx.shot(maint, 'comments-reading-marks-dark');
      await maint.eval(() => { document.body.classList.replace('theme-dark', 'theme-light'); return true; });
    }
    const tree = await maint.cdp.send('Accessibility.getFullAXTree', {}).catch(() => ({ nodes: [] }));
    ctx.note(`accessibility nodes in the window: ${(tree.nodes || []).length}`);
    const errors = await ctx.consoleErrors(maint, /orbit-comments|structure|comment/i);
    ctx.check('no console error from comments', errors.length === 0, errors.slice(0, 3));
  },
};
