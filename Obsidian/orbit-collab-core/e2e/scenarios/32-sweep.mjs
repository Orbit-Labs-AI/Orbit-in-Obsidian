// The kit sweep, round Feature 12 (0.1.0-dev.6): every dialog and view that the sweep moved onto the UI kit
// (orbit-collab-core/ui-kit.js) opens in the vault window and is photographed in the light and the dark theme: Orbit
// Decisions (the card in a note with its thread, Browse decisions, the decision dialog with its thread and the armed
// delete, the change history, New decision with the date picker, the member picker and the task picker, the quick
// vote), the thread in a Board task, in a note's margin and in the comment popover, the reminders dialog, the Orbit Board
// view of a Base, Orbit Projects (the list, an item, Connect GitHub, Publish and the settings) and Diagrams (the
// full-size button, the full view and the settings); in the sweep's second phase also Orbit Comments (the margin's
// header, a note's hook, a new comment's draft, the folded chip, the selection action and the Reading-view passage
// action, measured against the old float that pushed tables, code blocks and cards down), Orbit Identity (Identity and
// members, the member card, a new note, a member's profile, a document's priority and permission, the owners dialog
// and bar, the getting started guide, the two maintenance reports and the settings) and Orbit Split View's new
// buttons. Mechanical checks: every
// button inside those dialogs and views carries a kit class or is one of the listed exceptions, kit buttons have the
// kit's heights (24, 28 or 32 px), and the hooks that tests and the guide's screenshots use are there (data-action,
// data-option, data-source, data-scope, data-tab, data-field). Obsidian 1.15 opens Settings in its own window when
// community plugins are turned on, and every dialog then opens there; app.setting.close() brings them back.
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { waitSynced, syncNow, sleep, writeNote } from '../lib.mjs';
import { startMockGitHub, sampleState } from '../mock-github.mjs';

const FOLDER = '产品与研发/界面扫查', VOTE = `${FOLDER}/首页方案.md`, THREAD_NOTE = `${FOLDER}/需求说明.md`, DIAGRAM = `${FOLDER}/流程图.md`, PAGE = `${FOLDER}/发布说明.md`;
// A note in Reading view where each block that forms its own formatting context (a table, a code block, a card)
// follows a paragraph, whose passage action must not push it down.
const READING = `${FOLDER}/阅读视图.md`;
const PASSAGE = '首页先展示最近打开的项目，再展示团队动态。';
const TOKEN = 'e2e-test-token-maint-sweep-0123456789';

// Kit classes a button may carry (buttons inside .orbit-ui-segmented are the kit's too), and the buttons that lay out
// their own content, with the reason the report gives.
const KIT = ['orbit-ui-btn', 'orbit-ui-icon-btn', 'orbit-ui-pop-row', 'orbit-ui-switch', 'orbit-ui-filter-chip-open', 'orbit-ui-filter-chip-remove', 'orbit-ui-group-toggle', 'orbit-ui-th', 'orbit-ui-list-title',
  'orbit-ui-sentinel-more'];
const EXCEPTIONS = {
  'orbit-decisions-option': 'a vote option card (mark, label, voters, count and result bar)',
  'orbit-discussion-fold': 'a folded thread\'s summary row on the thread\'s grid (avatars, count, first words, time)',
  'orbit-trajectory-page': 'the history dialog\'s heading, which opens the page',
  'orbit-member-row': 'a member picker\'s row',
  'orbit-person': 'a member\'s avatar',
  'orbit-ui-date-field': 'a form field that shows a date',
  'orbit-ui-date-picker-day': 'a day of the calendar grid',
  'orbit-diagrams-icon-btn': 'Diagrams\' own icon button with the kit\'s measures (Diagrams runs without Identity)',
  'orbit-diagrams-btn': 'Diagrams\' own button with the kit\'s measures (Diagrams runs without Identity)',
  'orbit-comments-margin-chip': 'the folded margin\'s count marker (icon over the count) at the top of its marker strip',
  'orbit-comments-margin-changes': 'the marker strip\'s round changes button, as tall as the chip',
  'orbit-identity-member': 'a member row in Identity and members (avatar, name, login and chips)',
  'orbit-sweep-config-sync': 'a button of Orbit Sync\'s team settings, drawn by config-sync.js, which the sweep leaves as committed (it decides what is written)',
};

const ask = (host, plugin, body) => host.eval(async (plugin, body) => {
  try { return { ok: true, value: await window.app.plugins.plugins[plugin].api.request(body) }; } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, plugin, body);
async function until(test, tries = 30, wait = 500) {
  for (let i = 0; i < tries; i++) { const value = await test().catch(() => null); if (value) return value; await sleep(wait); }
  return null;
}
const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);
async function size(host, width, height = 860) {
  await host.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(450);
}
const settle = host => host.eval(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
// A photograph in the light and in the dark theme.
async function shots(ctx, host, name) {
  for (const dark of [false, true]) { await theme(host, dark); await sleep(300); await settle(host); await ctx.shot(host, `${name}-${dark ? 'dark' : 'light'}`); }
  // Back to light; the controls' colour transitions (120 ms) end before the next picture.
  await theme(host, false); await sleep(300);
}
// A close-up at twice the pixels of the last visible element that matches, for edges, heights and alignment.
async function zoom(ctx, host, name, selector, pad = 10) {
  const box = await host.eval((selector, pad) => {
    const node = [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length).at(-1);
    if (!node) return null;
    const r = node.getBoundingClientRect();
    return { x: Math.max(0, r.left - pad), y: Math.max(0, r.top - pad), width: Math.min(r.width + 2 * pad, window.innerWidth), height: Math.min(r.height + 2 * pad, window.innerHeight) };
  }, selector, pad);
  if (!box) return null;
  const { data } = await host.cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 2 } });
  const dir = path.join(ctx.results, 'shots'), file = path.join(dir, `sweep-${host.name}-zoom-${name}.png`);
  await mkdir(dir, { recursive: true }); await writeFile(file, Buffer.from(data, 'base64'));
  return file;
}
// Folds both sidebars and returns which were open; given that answer, opens those again.
const sidebars = (host, restore = null) => host.eval(restore => {
  const ws = window.app.workspace, splits = { left: ws.leftSplit, right: ws.rightSplit }, before = {};
  for (const [name, split] of Object.entries(splits)) {
    if (!split) continue;
    before[name] = !split.collapsed;
    if (restore ? restore[name] : false) split.expand?.(); else split.collapse?.();
  }
  return before;
}, restore);
// Closes dialogs, popovers and menus (Escape first, so their own handlers run), and parks the pointer.
async function closeAll(host) {
  for (let i = 0; i < 3; i++) {
    const open = await host.eval(() => document.querySelectorAll('.modal-container, .orbit-ui-popover, .orbit-ui-date-picker, .orbit-decisions-quick, .menu, .orbit-comment-panel:not([hidden])').length);
    if (!open) break;
    await host.key('Escape', 'Escape', 27); await sleep(250);
  }
  await host.eval(() => {
    for (const button of document.querySelectorAll('.modal-container .modal-close-button')) button.click();
    for (const el of document.querySelectorAll('.orbit-ui-popover, .orbit-ui-date-picker, .orbit-decisions-quick, .menu')) el.remove();
    document.getElementById('orbit-sweep-settings')?.remove();
    return true;
  });
  await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4, button: 'none' }).catch(() => {});
  await sleep(200);
}
const click = (host, selector, text = '') => host.eval((selector, text) => {
  const all = [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length && (!text || el.textContent.trim().includes(text)));
  const target = all[all.length - 1];
  if (!target) return false;
  target.scrollIntoView({ block: 'nearest' }); target.click();
  return true;
}, selector, text);
const waitFor = (host, selector) => until(() => host.eval(selector => [...document.querySelectorAll(selector)].some(el => el.getClientRects().length), selector), 20, 300);

// Page: every button inside the roots, sorted into kit controls, listed exceptions and offenders; and the heights of the
// visible kit buttons that are one line high.
function audit(selectors, kit, exceptions, board = false) {
  const roots = [...document.querySelectorAll(selectors)].filter((root, index, all) => !all.some((other, j) => j !== index && other.contains(root) && other !== root));
  const out = { roots: roots.length, buttons: 0, kit: 0, excepted: {}, offenders: [], heights: {}, threadHeights: {}, boardHeights: {} };
  // A root may be a button itself (the selection action, a Reading-view passage action).
  for (const root of roots) for (const button of [...(root.matches('button') ? [root] : []), ...root.querySelectorAll('button')]) {
    out.buttons++;
    const classes = button.classList;
    if (kit.some(name => classes.contains(name)) || button.parentElement?.classList.contains('orbit-ui-segmented')) {
      out.kit++;
      if (classes.contains('orbit-ui-btn') && !classes.contains('mod-link') && button.getClientRects().length && getComputedStyle(button).whiteSpace === 'nowrap') {
        // A thread's controls are counted apart; in the Board's dialogs they stay apart (the Board's stylesheet is its own).
        const height = Math.round(button.getBoundingClientRect().height * 10) / 10, into = button.closest('.orbit-discussion') ? (board ? out.boardHeights : out.threadHeights) : out.heights;
        into[height] = (into[height] || 0) + 1;
      }
      continue;
    }
    const known = Object.keys(exceptions).find(name => classes.contains(name));
    if (known) { out.excepted[known] = (out.excepted[known] || 0) + 1; continue; }
    out.offenders.push(`${button.className || '(no class)'} “${button.textContent.trim().slice(0, 24)}”`);
  }
  return out;
}

export default {
  name: 'sweep', fixture: 'teamhub', devices: ['maint'], timeout: 900000,
  title: 'Kit sweep: Decisions, threads, reminders, the Bases view, Projects and Diagrams on the UI kit in light and dark, with the kit-class audit and the hooks',
  async run(ctx) {
    const host = ctx.hosts.maint;
    await waitSynced(host);
    const front = await host.eval(async () => {
      try { window.app.setting?.close?.(); } catch { /* Not open. */ }
      for (let i = 0; i < 20 && window.activeWindow !== window; i++) await new Promise(resolve => setTimeout(resolve, 150));
      return window.activeWindow === window;
    });
    ctx.require(front, 'dialogs would open in another window (Settings stayed open)');
    const darkBefore = await host.eval(() => document.body.classList.contains('theme-dark'));
    const totals = { roots: 0, buttons: 0, kit: 0, excepted: {}, offenders: [], heights: {}, threadHeights: {}, boardHeights: {} };
    const sweep = async (label, selectors, { board = false } = {}) => {
      const found = await host.eval(audit, selectors, KIT, EXCEPTIONS, board);
      totals.roots += found.roots; totals.buttons += found.buttons; totals.kit += found.kit;
      for (const [name, count] of Object.entries(found.excepted)) totals.excepted[name] = (totals.excepted[name] || 0) + count;
      for (const key of ['heights', 'threadHeights', 'boardHeights']) for (const [height, count] of Object.entries(found[key])) totals[key][height] = (totals[key][height] || 0) + count;
      totals.offenders.push(...found.offenders.map(text => `${label}: ${text}`));
      ctx.note(`${label}: ${found.buttons} buttons in ${found.roots} root(s), ${found.kit} kit${found.offenders.length ? `, offenders ${found.offenders.join('; ')}` : ''}`);
      return found;
    };
    const hooks = {};
    const mock = await startMockGitHub({ state: { ...sampleState(), viewer: 'maint' }, token: TOKEN });
    try {
      await size(host, 1200);
      // ----- Seed: a vote with a ballot and a thread, a task with a thread, a note thread, a diagram, a bound project.
      await writeNote(host, VOTE, '---\norigin: human\n---\n\n## 背景\n\n首页改版有三个方向，需要在周五前定下来。\n\n## 待决定\n\n');
      await writeNote(host, THREAD_NOTE, `---\norigin: human\n---\n\n## 首页\n\n${PASSAGE}\n\n## 范围\n\n本期只改首页。\n`);
      await writeNote(host, DIAGRAM, '---\norigin: human\n---\n\n## 发布流程\n\n```mermaid\nflowchart LR\n  A[写说明] --> B[审阅] --> C[发布]\n  B --> D[修改] --> B\n```\n');
      await writeNote(host, PAGE, '---\norigin: human\n---\n\n## 发布说明\n\n这一版修好了首页的加载顺序。\n');
      await writeNote(host, READING, ['---', 'origin: human', '---', '', '## 阅读视图', '', '第一段：表格前面的一段话，评论按钮不能把表格往下推。', '',
        '| 页面 | 状态 |', '| --- | --- |', '| 首页 | 进行中 |', '| 看板 | 已完成 |', '', '第二段：代码块前面的一段话。', '', '```js', 'console.log("orbit");', '```', '',
        '第三段：卡片前面的一段话。', '', '[acme/widgets](https://github.com/acme/widgets "card")', ''].join('\n'));
      const vote = await ask(host, 'orbit-decisions', { operation: 'decision.create', values: { title: '新版首页先上线哪个方案？', options: ['方案甲：保留列表', '方案乙：卡片网格', '方案丙：按项目分组，项目多时先折叠'],
        context: '三个方案的设计稿都在需求说明里。', allowOther: true }, insert: { path: VOTE, heading: '待决定' } });
      ctx.require(vote.ok, `decision.create failed: ${vote.error}`);
      const decision = vote.value?.decision?.id || vote.value?.decision;
      await host.eval(async id => { await window.app.plugins.plugins['orbit-decisions'].api.vote(id, ['option-2']); return true; }, decision);
      const task = await ask(host, 'orbit-identity', { operation: 'task.create', values: { title: '整理首页改版的验收清单', assignees: ['maint'], priority: 'high', status: 'in-progress' } });
      const comments = await host.eval(async (decision, taskId, path, passage) => {
        const api = window.app.plugins.plugins['orbit-identity'].api, comments = api.comments, made = {};
        const add = async (kind, id, text, parentId = '') => comments.add({ topicKind: kind, topicId: id, parentId, text, ...comments.revision(kind, id),
          ...(parentId ? { expectedParentHeads: [...(api.get('comment', parentId)?.heads || [])] } : {}) });
        try {
          // A root with four replies (the middle two fold behind "Show 2 more replies"), a reaction on it, and a long
          // comment that is clamped behind "Show more"; the last reply is deleted just before its picture (Undo).
          const root = await add('decision', decision, '方案乙在小屏幕上会不会太挤？');
          for (const text of ['设计稿里已经按 600 像素宽度检查过，卡片会折成两列。', '两列时标题会不会被截断？', '标题最多两行，超出部分用省略号。', '好的，那我先按方案乙准备验收。']) made.last = (await add('decision', decision, text, root.id)).id;
          await comments.react(root.id, 'like', { ...comments.revision('decision', decision), expectedCommentHeads: [...api.get('comment', root.id).heads], expectedHeads: [] });
          await add('decision', decision, ['方案丙的好处：', '', '- 项目多的成员一眼能看到分组；', '- 折叠后首页仍然很短；', '- 和看板的分组方式一致；', '- 以后加“置顶项目”也容易。', '',
            '不足：第一次打开时需要多点一次才能展开分组，新成员可能找不到最近的页面。', '', '我倾向于先上方案乙，下个版本再试方案丙。'].join('\n'));
          made.decision = decision;
          if (taskId) await add('task', taskId, '验收清单先列首页的三个状态：空、少量、很多项目。');
          await comments.refresh({ scan: true });
          const doc = comments.document(path), file = window.app.vault.getAbstractFileByPath(path), raw = await window.app.vault.read(file), from = raw.indexOf(passage);
          const anchor = await comments.capture({ path, expectedHash: doc.documentHash, from, to: from + passage.length });
          made.thread = (await comments.add({ topicKind: 'document', text: '最近打开的项目最多显示几个？', anchor, expectedSourceHash: doc.documentHash })).id;
          made.ok = true;
        } catch (error) { made.error = String(error?.message || error); }
        return made;
      }, decision, task.value?.id || '', THREAD_NOTE, PASSAGE);
      ctx.note(`seeded: decision ${Boolean(decision)}, task ${task.ok}, threads ${comments.ok ? 'ok' : comments.error}`);
      await host.eval(async base => { await window.app.plugins.plugins['orbit-projects'].updateSettings({ apiBase: base }); return true; }, mock.url);
      const bound = await ask(host, 'orbit-projects', { operation: 'projects.set', projects: { sweep: { name: '界面扫查', folder: FOLDER, repo: 'acme/widgets' } } });
      const connected = await host.eval(async token => { try { return (await window.app.plugins.plugins['orbit-projects'].connect({ source: 'token', token })).login; } catch (error) { return String(error?.message || error); } }, TOKEN);
      ctx.note(`project bound ${bound.ok ? 'yes' : bound.error}; connected as ${connected}`);
      await syncNow(host);

      // ----- 1. The decision card in its note, with its thread open.
      await host.eval(async path => { const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'preview' } }); return true; }, VOTE);
      await waitFor(host, '.orbit-decisions-card');
      await click(host, '.orbit-decisions-card .orbit-discussion-toggle');
      await sleep(600);
      hooks.vote = await host.eval(() => Boolean(document.querySelector('.orbit-decisions-card button[data-action="vote"]')));
      await shots(ctx, host, 'card');
      await zoom(ctx, host, 'card', '.orbit-decisions-card');
      await zoom(ctx, host, 'card-thread', '.orbit-decisions-discussion');
      await sweep('card', '.orbit-decisions-card, .orbit-decisions-discussion');

      // ----- 2. Browse decisions.
      await host.eval(() => window.app.commands.executeCommandById('orbit-decisions:open-decision'));
      if (await waitFor(host, '.modal.orbit-decisions-list-modal')) { await sleep(300); await shots(ctx, host, 'browse'); await sweep('browse', '.modal.orbit-decisions-list-modal'); }
      else ctx.note('Browse decisions did not open');
      await closeAll(host);

      // ----- 3. The decision dialog: ballot, thread, the armed delete, at 1,200 and 600 px.
      await host.eval(id => { window.app.plugins.plugins['orbit-decisions'].api.openDecision(id); return true; }, decision);
      if (await waitFor(host, '.modal.orbit-decisions-reader-modal')) {
        await sleep(500);
        hooks.options = await host.eval(() => [...document.querySelectorAll('.orbit-decisions-reader-modal button.orbit-decisions-option[data-option]')].map(node => node.dataset.option));
        await shots(ctx, host, 'decision');
        // The thread unfolded: reaction totals, folded replies, a clamped comment; then a reply deleted (Deleted · Undo).
        await host.eval(() => { const thread = document.querySelector('.orbit-decisions-reader-modal .orbit-decisions-thread'); thread?.querySelector('button.orbit-discussion-fold')?.click(); thread?.scrollIntoView({ block: 'start' }); return true; });
        await sleep(600);
        await shots(ctx, host, 'decision-thread');
        await zoom(ctx, host, 'decision-thread', '.orbit-decisions-reader-modal .orbit-decisions-thread .orbit-discussion-thread');
        hooks.thread = await host.eval(() => {
          const thread = document.querySelector('.orbit-decisions-reader-modal .orbit-decisions-thread');
          const visible = selector => [...thread.querySelectorAll(selector)].filter(node => node.getClientRects().length).length;
          return { reactions: visible('button.orbit-ui-btn.orbit-discussion-reaction'), replies: visible('button.orbit-ui-btn.mod-link.orbit-discussion-replies'), more: visible('button.orbit-ui-btn.mod-link.orbit-discussion-more-text'),
            reply: thread.querySelectorAll('button[data-action="reply"]').length, toggle: Boolean(document.querySelector('.orbit-decisions-reader-modal button.orbit-ui-btn.mod-quiet.orbit-discussion-toggle')) };
        });
        if (comments.last) {
          await host.eval(async (id, decision) => { const comments = window.app.plugins.plugins['orbit-identity'].api.comments, api = window.app.plugins.plugins['orbit-identity'].api;
            await comments.edit(id, { deleted: true }, { ...comments.revision('decision', decision), expectedHeads: [...api.get('comment', id).heads] }); return true; }, comments.last, comments.decision);
          await sleep(700);
          hooks.undo = await host.eval(() => [...document.querySelectorAll('.orbit-decisions-reader-modal button.orbit-ui-btn.mod-link.orbit-discussion-undo')].filter(node => node.getClientRects().length).length);
          await host.eval(() => { document.querySelector('.orbit-decisions-reader-modal .orbit-discussion-undo')?.scrollIntoView({ block: 'center' }); return true; });
          await zoom(ctx, host, 'decision-thread-undo', '.orbit-decisions-reader-modal .orbit-decisions-thread .orbit-discussion-thread');
        }
        await sweep('decision dialog', '.modal.orbit-decisions-reader-modal');
        // The delete arms on the first click (a red fill that says what goes with it); leaving the button disarms it.
        const armed = await host.eval(() => {
          const button = document.querySelector('.orbit-decisions-reader-modal [data-action="delete"]');
          if (!button || button.hidden) return null;
          button.scrollIntoView({ block: 'nearest' }); button.click();
          return { armed: button.classList.contains('is-armed'), primary: button.classList.contains('mod-primary'), danger: button.classList.contains('mod-danger'), label: button.textContent.trim().length };
        });
        hooks.delete = armed;
        await sleep(200); await ctx.shot(host, 'decision-delete-armed-light');
        await zoom(ctx, host, 'decision-footer-armed', '.orbit-decisions-reader-modal .orbit-decisions-footer');
        // Leaving the button disarms it (it was armed by a script, so it gets the focus first).
        hooks.disarmed = await host.eval(() => { const button = document.querySelector('.orbit-decisions-reader-modal [data-action="delete"]'); button?.focus(); button?.blur(); return button ? !button.classList.contains('is-armed') && button.classList.contains('mod-quiet') : null; });
        await sleep(300);
        await zoom(ctx, host, 'decision-footer', '.orbit-decisions-reader-modal .orbit-decisions-footer');
        await size(host, 600);
        await host.eval(() => { document.querySelector('.orbit-decisions-reader-modal .modal-content')?.scrollTo?.(0, 0); return true; });
        await shots(ctx, host, 'decision-600');
        await size(host, 1200);
        // ----- 4. Its change history (trajectory.js).
        if (await click(host, '.orbit-decisions-reader-modal .orbit-decisions-hero-line button.orbit-ui-btn')) {
          if (await waitFor(host, '.modal.orbit-trajectory-modal')) { await sleep(800); await shots(ctx, host, 'history'); await sweep('history', '.modal.orbit-trajectory-modal'); }
        }
      } else ctx.note('the decision dialog did not open');
      await closeAll(host);

      // ----- 5. New decision with More settings, the date picker, the member picker and the task picker.
      await host.eval(() => { void window.app.plugins.plugins['orbit-decisions'].api.create({ title: '下次周会改到周几？' }); return true; });
      if (await waitFor(host, '.modal.orbit-decisions-create-modal')) {
        await sleep(300);
        hooks.createFields = await host.eval(() => [...document.querySelectorAll('.orbit-decisions-create-modal [data-field]')].map(node => node.dataset.field));
        await shots(ctx, host, 'create');
        await host.eval(() => { const details = document.querySelector('.orbit-decisions-create-modal details.orbit-decisions-advanced'); if (details) details.open = true; return true; });
        await sleep(300);
        await shots(ctx, host, 'create-more');
        await sweep('new decision', '.modal.orbit-decisions-create-modal');
        await size(host, 600); await shots(ctx, host, 'create-600'); await size(host, 1200);
        if (await click(host, '.orbit-decisions-create-modal button.orbit-ui-date-field') && await waitFor(host, '.orbit-ui-date-picker')) {
          await sleep(300); await shots(ctx, host, 'date-picker'); await sweep('date picker', '.orbit-ui-date-picker');
          await host.key('Escape', 'Escape', 27); await sleep(300);
        }
        if (await click(host, '.orbit-decisions-create-modal .orbit-decisions-voter-picker button.orbit-ui-btn') && await waitFor(host, '.modal.orbit-member-picker')) {
          await sleep(300); await shots(ctx, host, 'member-picker'); await sweep('member picker', '.modal.orbit-member-picker');
          await host.key('Escape', 'Escape', 27); await sleep(300);
        }
        if (await click(host, '.orbit-decisions-create-modal .orbit-decisions-task-picker button.orbit-ui-btn') && await waitFor(host, '.modal.orbit-picker')) {
          await sleep(300); await shots(ctx, host, 'task-picker'); await sweep('task picker', '.modal.orbit-picker');
          await host.key('Escape', 'Escape', 27); await sleep(300);
        }
      } else ctx.note('New decision did not open');
      await closeAll(host);

      // ----- 6. The quick vote at the cursor.
      await host.eval(async path => {
        const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'source' } });
        await new Promise(resolve => setTimeout(resolve, 400));
        // The quick vote opens on an empty line of its own.
        const editor = leaf.view.editor; editor.focus(); const last = editor.lastLine(); editor.setCursor({ line: last, ch: editor.getLine(last).length });
        editor.replaceSelection('\n\n');
        window.app.commands.executeCommandById('orbit-decisions:start-vote');
        return true;
      }, THREAD_NOTE);
      if (await waitFor(host, '.orbit-decisions-quick')) {
        await sleep(300); await shots(ctx, host, 'quick-vote'); await zoom(ctx, host, 'quick-vote', '.orbit-decisions-quick');
        await sweep('quick vote', '.orbit-decisions-quick'); hooks.kbd = await host.eval(() => Boolean(document.querySelector('.orbit-decisions-quick button.mod-primary .orbit-ui-kbd')));
      }
      else ctx.note('the quick vote did not open');
      await closeAll(host);

      // ----- 7. The thread of a Board task (the task dialog) and of a note (the margin).
      if (task.ok) {
        await host.eval(id => { void window.app.plugins.plugins['orbit-board']?.api?.openTask?.(id); return true; }, task.value.id);
        if (await waitFor(host, '.modal-container .orbit-discussion')) { await sleep(600); await shots(ctx, host, 'task-thread'); await sweep('task thread', '.modal-container .orbit-discussion', { board: true }); }
        else ctx.note('the task dialog showed no thread');
        await closeAll(host);
      }
      if (comments.thread) {
        // The margin needs room beside the text: a wide window without sidebars, and the margin unfolded.
        const opened = await sidebars(host);
        await size(host, 1600);
        await host.eval(async (path, id) => {
          const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'source' } });
          await new Promise(resolve => setTimeout(resolve, 500));
          await window.app.plugins.plugins['orbit-comments'].api.reveal({ topicId: id }); return true;
        }, THREAD_NOTE, comments.thread);
        await sleep(500);
        // A folded margin opens from its chip (a click without a pointer puts the focus inside, which keeps it open); the
        // pointer then rests on the open note, so the margin does not fold again while it is photographed.
        await host.eval(() => { const margin = document.querySelector('.workspace-leaf.mod-active .orbit-comments-margin.is-folded'); margin?.querySelector('.orbit-comments-margin-chip')?.click(); return true; });
        const NOTE = '.workspace-leaf.mod-active .orbit-comments-note.is-active';
        if (await waitFor(host, `${NOTE} .orbit-discussion`)) {
          const point = await host.eval(note => { const box = document.querySelector(note).getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + Math.min(box.height / 2, 40)) }; }, NOTE);
          await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, button: 'none' });
          await sleep(500);
          hooks.margin = (await sweep('margin thread', `${NOTE} .orbit-discussion`)).roots;
          await shots(ctx, host, 'margin-thread'); await zoom(ctx, host, 'margin-thread', NOTE);
        } else ctx.note(`the margin showed no thread (${await host.eval(() => document.querySelector('.workspace-leaf.mod-active .orbit-comments-margin')?.className || 'no margin')})`);
        await size(host, 1200);
        await sidebars(host, opened);

        // ----- 7b. The same thread in the popover beside its passage (no margin, a narrow pane, or the margin turned
        // off), with the popover's close button (comment-panel.js), which then closes it.
        await host.eval(async (path, id) => {
          const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'source' } });
          await new Promise(resolve => setTimeout(resolve, 400));
          await window.app.plugins.plugins['orbit-comments'].showThread(id); return true;
        }, THREAD_NOTE, comments.thread);
        const PANEL = '.orbit-comments-popover.orbit-comment-panel';
        if (await waitFor(host, `${PANEL} .orbit-discussion`)) {
          await sleep(400);
          hooks.popover = await host.eval(panel => {
            const button = document.querySelector(`${panel} .orbit-comment-panel-close`);
            return button ? { quiet: button.classList.contains('orbit-ui-btn') && button.classList.contains('mod-quiet'), height: Math.round(button.getBoundingClientRect().height), label: button.textContent.trim() } : null;
          }, PANEL);
          await shots(ctx, host, 'comment-popover'); await zoom(ctx, host, 'comment-popover', PANEL);
          await sweep('comment popover', PANEL);
          await click(host, `${PANEL} .orbit-comment-panel-close`); await sleep(300);
          hooks.popoverClosed = await host.eval(panel => ![...document.querySelectorAll(panel)].some(el => !el.hidden && el.getClientRects().length), PANEL);
        } else ctx.note('the comment popover did not open');
        await closeAll(host);
      }

      // ----- 7c. The reminders dialog (reminders.js), which Orbit Identity shows while Orbit Notify is off: Notify leaves
      // the plugin registry for the synchronous part of show(). The seeded task has no due date, so maint has a reminder.
      const reminders = await host.eval(async () => {
        const registry = window.app.plugins.plugins, notify = registry['orbit-notify'], service = registry['orbit-identity']?.reminderService;
        if (!service) return 'no reminder service';
        let pending;
        delete registry['orbit-notify'];
        try { pending = service.show(); } finally { if (notify) registry['orbit-notify'] = notify; }
        try { await pending; return true; } catch (error) { return String(error?.message || error); }
      });
      if (reminders === true && await waitFor(host, '.modal-container .modal')) {
        await sleep(300);
        hooks.reminders = await host.eval(() => ({ rows: document.querySelectorAll('.modal-container .orbit-reminder').length,
          buttons: [...document.querySelectorAll('.modal-container .orbit-reminder-actions')].slice(0, 1).flatMap(row => [...row.querySelectorAll('button')].map(button => button.className)) }));
        await shots(ctx, host, 'reminders'); await zoom(ctx, host, 'reminders', '.modal-container .orbit-reminder');
        await sweep('reminders', '.modal-container .modal');
      } else ctx.note(`the reminders dialog did not open (${reminders})`);
      await closeAll(host);

      // ----- 7d. The Orbit Board view of a Base (bases-view.js): a Base with the task notes' filters and only that view.
      // The view lists managed task notes inside the store's tasks folder (records/tasks), as tasks.base does; tasks of
      // this build live in the members' task files, so in this vault it draws the kit's empty state instead of rows.
      const based = await host.eval(async folder => {
        const app = window.app, bases = app.internalPlugins?.plugins?.bases;
        if (bases && !bases.enabled) await bases.enable?.(true);
        const source = app.vault.getFiles().find(file => /(^|\/)records\/tasks\.base$/i.test(file.path));
        if (!source) return 'no tasks.base in the store';
        const text = (await app.vault.read(source)).replace(/views:[\s\S]*$/, 'views:\n  - type: orbit-board\n    name: Board\n');
        const path = `${folder}/任务看板.base`;
        const file = app.vault.getAbstractFileByPath(path) || await app.vault.create(path, text);
        await app.workspace.getLeaf(false).openFile(file);
        return true;
      }, FOLDER);
      if (based === true && await waitFor(host, '.orbit-bases-view .orbit-bases-row, .orbit-bases-view .orbit-ui-empty')) {
        await sleep(400);
        // The pointer on the first row shows its button that opens the task's note.
        const point = await host.eval(() => { const box = document.querySelector('.orbit-bases-view .orbit-bases-row')?.getBoundingClientRect(); return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } : null; });
        if (point) { await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, button: 'none' }); await sleep(300); }
        hooks.bases = await host.eval(() => {
          const view = document.querySelector('.orbit-bases-view'), row = view.querySelector('.orbit-bases-row');
          return { rows: view.querySelectorAll('.orbit-bases-row').length, chip: row?.querySelector('.orbit-ui-chip')?.textContent || '', open: Boolean(row?.querySelector('button.orbit-ui-icon-btn')),
            empty: view.querySelector('.orbit-ui-empty')?.textContent.trim() || '' };
        });
        if (!hooks.bases.rows) ctx.note(`the Base lists no task note: tasks of this build live in the members' task files, outside the store's tasks folder that the view and tasks.base read (${hooks.bases.empty})`);
        await shots(ctx, host, 'bases'); await zoom(ctx, host, 'bases', '.orbit-bases-view');
        await sweep('bases view', '.orbit-bases-view');
      } else ctx.note(`the Orbit Board view of a Base did not draw (${based === true ? await host.eval(() => document.querySelector('.workspace-leaf.mod-active .view-content')?.textContent?.slice(0, 120) || 'no view') : based})`);
      await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4, button: 'none' }).catch(() => {});

      // ----- 8. Orbit Projects: the list, an item, Connect GitHub, Publish.
      await host.eval(async () => { await window.app.plugins.plugins['orbit-projects'].api.open({ project: 'sweep' }); return true; });
      // The view's own content (Obsidian's view header above it has Obsidian's buttons).
      const VIEW = '.workspace-leaf-content[data-type="orbit-projects"] > .view-content';
      if (await waitFor(host, `${VIEW} .orbit-ui-segmented`)) {
        await until(() => host.eval(view => document.querySelectorAll(`${view} .orbit-projects-row`).length > 0, VIEW), 20, 500);
        hooks.projects = await host.eval(view => ({ tabs: [...document.querySelectorAll(`${view} [data-tab]`)].map(node => node.dataset.tab), scope: [...document.querySelectorAll(`${view} [data-scope]`)].map(node => node.dataset.scope),
          filter: Boolean(document.querySelector(`${view} input[data-field="filter"]`)) }), VIEW);
        await host.eval(view => { document.querySelector(`${view} [data-scope="everyone"]`)?.click(); return true; }, VIEW);
        await sleep(600);
        await shots(ctx, host, 'projects');
        await zoom(ctx, host, 'projects-controls', `${VIEW} .orbit-projects-header, ${VIEW} .orbit-projects-controls`);
        await zoom(ctx, host, 'projects-header', `${VIEW} .orbit-projects-header`);
        await sweep('projects view', VIEW);
        // The relative times the view prints (its 更新 line and each row's), later also the item's.
        const times = view => [...document.querySelectorAll(`${view} *`)].filter(node => !node.children.length && /前|更新|创建|刚刚|昨天/.test(node.textContent)).map(node => node.textContent.trim());
        hooks.times = await host.eval(times, VIEW);
        await size(host, 600); await shots(ctx, host, 'projects-600'); await size(host, 1200);
        if (await click(host, `${VIEW} .orbit-projects-row .orbit-ui-list-title`)) {
          await waitFor(host, `${VIEW} .orbit-projects-detail-header`); await sleep(600);
          hooks.times.push(...await host.eval(times, VIEW));
          hooks.disclosures = await host.eval(view => [...document.querySelectorAll(`${view} .orbit-projects-detail details`)]
            .map(node => node.classList.contains('orbit-ui-section') && Boolean(node.querySelector(':scope > summary.orbit-ui-section-header > .orbit-ui-section-title'))), VIEW);
          await host.eval(view => { for (const node of document.querySelectorAll(`${view} .orbit-projects-detail details.orbit-projects-section`)) node.open = true; return true; }, VIEW);
          await sleep(200);
          await shots(ctx, host, 'projects-item'); await sweep('projects item', VIEW);
          await click(host, `${VIEW} [data-action="back"]`); await sleep(300);
        }
      } else ctx.note('the projects view did not open');
      await host.eval(() => { window.app.plugins.plugins['orbit-projects'].openConnect(); return true; });
      if (await waitFor(host, '.modal.orbit-projects-connect')) {
        await sleep(300);
        hooks.sources = await host.eval(() => [...document.querySelectorAll('.orbit-projects-connect [data-source]')].map(node => node.dataset.source));
        await shots(ctx, host, 'connect'); await sweep('connect', '.modal.orbit-projects-connect');
      }
      await closeAll(host);
      await host.eval(async path => { const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'preview' } }); window.app.commands.executeCommandById('orbit-projects:publish'); return true; }, PAGE);
      if (await waitFor(host, '.modal.orbit-projects-publish')) { await sleep(400); await shots(ctx, host, 'publish'); await sweep('publish', '.modal.orbit-projects-publish'); }
      else ctx.note('Publish did not open');
      await closeAll(host);

      // ----- 9. Settings tabs of Orbit Projects and Diagrams, drawn into the vault window (Settings is a window of its own).
      for (const id of ['orbit-projects', 'orbit-diagrams', 'orbit-identity', 'orbit-comments', 'orbit-sync']) {
        const shown = await host.eval(id => {
          const setting = window.app.setting, tab = [...(setting?.pluginTabs || []), ...(setting?.settingTabs || [])].find(item => item.id === id);
          if (!tab) return false;
          const box = document.createElement('div');
          box.id = 'orbit-sweep-settings'; box.className = 'vertical-tab-content-container';
          box.style.cssText = 'position:fixed;inset:32px 96px;z-index:60;overflow:auto;padding:24px 32px;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:12px;box-shadow:var(--shadow-l)';
          document.body.appendChild(box); box.appendChild(tab.containerEl); tab.display();
          // In Orbit Sync's tab every button that is not the kit's is a team-settings button of config-sync.js (the tab's
          // own Details is a kit button); the audit lists them as such.
          if (id === 'orbit-sync') for (const node of box.querySelectorAll('button:not(.orbit-ui-btn)')) node.classList.add('orbit-sweep-config-sync');
          return true;
        }, id);
        if (!shown) { ctx.note(`no settings tab ${id}`); continue; }
        await sleep(300);
        await shots(ctx, host, `settings-${id}`); await sweep(`settings ${id}`, '#orbit-sweep-settings');
        await host.eval(() => { document.getElementById('orbit-sweep-settings')?.remove(); return true; });
      }

      // ----- 10. Diagrams: the full-size button over a diagram (hovered) and the full view.
      await host.eval(async path => { const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'preview' } }); return true; }, DIAGRAM);
      if (await waitFor(host, '.orbit-diagrams-tools button')) {
        const point = await host.eval(() => { const box = document.querySelector('.mermaid').getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; });
        await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, button: 'none' });
        await sleep(400);
        await shots(ctx, host, 'diagram');
        await zoom(ctx, host, 'diagram-tools', '.orbit-diagrams-tools', 16);
        await sweep('diagram tools', '.orbit-diagrams-tools');
        await click(host, '.orbit-diagrams-tools button');
        if (await waitFor(host, '.modal.orbit-diagrams-modal')) { await sleep(500); await shots(ctx, host, 'diagram-full'); await sweep('diagram full view', '.modal.orbit-diagrams-modal'); }
      } else ctx.note('the diagram showed no full-size button');
      await closeAll(host);

      // ===== Phase B: Orbit Comments, Orbit Identity, Orbit Split View.
      // ----- 11. A note's margin: the header bar (forced to show), a note's data-topic-id, a new comment's draft and,
      // once the pointer leaves, the folded rail's chip.
      if (comments.thread) {
        const opened = await sidebars(host);
        await size(host, 1600);
        await host.eval(async (path, id) => {
          const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'source' } });
          await new Promise(resolve => setTimeout(resolve, 500));
          await window.app.plugins.plugins['orbit-comments'].api.reveal({ topicId: id }); return true;
        }, THREAD_NOTE, comments.thread);
        await sleep(500);
        await host.eval(() => { document.querySelector('.workspace-leaf.mod-active .orbit-comments-margin.is-folded .orbit-comments-margin-chip')?.click(); return true; });
        const MARGIN = '.workspace-leaf.mod-active .orbit-comments-margin';
        if (await waitFor(host, `${MARGIN} .orbit-comments-note`)) {
          const point = await host.eval(margin => { const box = document.querySelector(`${margin} .orbit-comments-note`).getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + 20) }; }, MARGIN);
          await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, button: 'none' });
          await host.eval(margin => { document.querySelector(margin)?.classList.add('is-header-shown'); return true; }, MARGIN);
          await sleep(400);
          hooks.marginHeader = await host.eval(margin => { const header = document.querySelector(`${margin} .orbit-comments-margin-header`);
            return { segmented: header?.querySelectorAll('.orbit-ui-segmented[data-group="resolved"] > button[role="radio"]').length || 0, tools: header?.querySelectorAll('button.orbit-ui-icon-btn').length || 0 }; }, MARGIN);
          hooks.topic = await host.eval((margin, id) => Boolean(document.querySelector(`${margin} .orbit-comments-note[data-topic-id="${id}"]`)), MARGIN, comments.thread);
          await shots(ctx, host, 'margin-header'); await zoom(ctx, host, 'margin-header', `${MARGIN} .orbit-comments-margin-header`, 12);
          await sweep('margin', MARGIN);
          await host.eval(margin => { document.querySelector(margin)?.classList.remove('is-header-shown'); return true; }, MARGIN);
          // A new comment on the whole document: the draft card's Cancel and Send.
          await host.eval(() => window.app.commands.executeCommandById('orbit-comments:comment-document'));
          const DRAFT = `${MARGIN} .orbit-comments-note.is-draft, .orbit-comments-popover.orbit-comment-panel:not([hidden])`;
          if (await waitFor(host, DRAFT)) {
            await sleep(400);
            hooks.draft = await host.eval(draft => [...document.querySelectorAll(draft)].flatMap(node => [...node.querySelectorAll('.orbit-discussion-submit button')].map(button => button.className)), DRAFT);
            await shots(ctx, host, 'comment-draft'); await zoom(ctx, host, 'comment-draft', DRAFT);
            await sweep('comment draft', DRAFT);
            await host.key('Escape', 'Escape', 27); await sleep(400);
          } else ctx.note('Comment on the whole document showed no draft');
          // Folded: the focus goes back to the text and the pointer rests there, and the rail folds to its marker strip
          // under the count chip.
          await host.eval(() => { document.activeElement?.blur?.(); window.app.workspace.activeEditor?.editor?.focus(); return true; });
          await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 300, y: 420, button: 'none' });
          hooks.chip = await until(() => host.eval(margin => { const chip = document.querySelector(`${margin} .orbit-comments-margin-chip`); return chip && !chip.hidden && chip.getClientRects().length ? chip.getAttribute('aria-label') : null; }, MARGIN), 16, 300);
          if (hooks.chip) { await sleep(300); await zoom(ctx, host, 'margin-chip', `${MARGIN} .orbit-comments-margin-chip`, 24); await sweep('margin chip', `${MARGIN} .orbit-comments-margin-top`); }
        } else ctx.note('the margin showed no note');
        // ----- 12. The selection action beside a selection in Source mode (comment-selection.js).
        hooks.selection = await host.eval(async () => {
          const editor = window.app.workspace.activeEditor?.editor;
          if (!editor) return null;
          editor.focus();
          const text = editor.getValue(), from = text.indexOf('本期只改首页');
          if (from < 0) return null;
          editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(from + 6));
          for (let i = 0; i < 20; i++) {
            const control = [...document.querySelectorAll('button.orbit-comment-selection')].find(node => !node.hidden && node.getClientRects().length);
            if (control) return control.className;
            await new Promise(resolve => setTimeout(resolve, 150));
          }
          return '';
        });
        if (hooks.selection) {
          await sleep(300); await shots(ctx, host, 'selection'); await zoom(ctx, host, 'selection', 'button.orbit-comment-selection:not([hidden])', 16);
          await sweep('selection action', 'button.orbit-comment-selection:not([hidden])');
        } else ctx.note(`the selection action did not show (${hooks.selection})`);
        await host.eval(() => { const editor = window.app.workspace.activeEditor?.editor; editor?.setCursor(editor.offsetToPos(0)); return true; });
        await size(host, 1200);
        await sidebars(host, opened);
      }

      // ----- 13. Reading view: the passage action sits in its section and moves nothing. The positions of the table, the
      // code block and the card with the action, without it, and under the earlier rule that floated it.
      await host.eval(async path => { const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'preview' } }); return true; }, READING);
      const READ = '.workspace-leaf.mod-active .markdown-reading-view';
      if (await waitFor(host, `${READ} .orbit-comments-passage`)) {
        await until(() => host.eval(read => Boolean(document.querySelector(`${read} :is(.tweet-card-host, .link-card)`)), READ), 12, 400);
        await sleep(400);
        hooks.reading = await host.eval(read => {
          const sizer = document.querySelector(`${read} .markdown-preview-sizer`), origin = () => sizer.getBoundingClientRect().top;
          const find = { table: 'table', code: 'pre', card: ':is(.tweet-card-host, .link-card)' };
          // The first visible match (Obsidian keeps the front matter as a hidden <pre>).
          const tops = () => Object.fromEntries(Object.entries(find).map(([key, selector]) => { const node = [...sizer.querySelectorAll(selector)].find(item => item.getClientRects().length); return [key, node ? Math.round(node.getBoundingClientRect().top - origin()) : null]; }));
          const section = [...sizer.querySelectorAll('.orbit-comments-section')].find(node => node.textContent.includes('第一段')), button = section?.querySelector(':scope > .orbit-comments-passage');
          const place = () => { if (!section || !button) return null; const s = section.getBoundingClientRect(), b = button.getBoundingClientRect();
            return { top: Math.round(b.top - s.top), bottom: Math.round(b.bottom - s.bottom), right: Math.round(s.right - b.right), height: Math.round(b.height), section: Math.round(s.height) }; };
          const style = document.head.appendChild(document.createElement('style'));
          const now = { tops: tops(), button: place() };
          style.textContent = '.orbit-comments-passage { display: none !important; }';
          const none = { tops: tops() };
          style.textContent = '.orbit-comments-section { position: static !important; } .orbit-comments-section > .orbit-comments-passage { position: static !important; float: inline-end !important; margin: 2px !important; }';
          const old = { tops: tops(), button: place() };
          style.remove();
          return { now, none, old, sections: sizer.querySelectorAll('.orbit-comments-section').length, kit: button?.className || '' };
        }, READ);
        ctx.note(`Reading view: ${JSON.stringify(hooks.reading)}`);
        const point = await host.eval(read => { const node = [...document.querySelectorAll(`${read} .orbit-comments-section`)].find(item => item.textContent.includes('第一段')); const box = node.getBoundingClientRect(); return { x: Math.round(box.left + 60), y: Math.round(box.top + box.height / 2) }; }, READ);
        await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, button: 'none' });
        await sleep(400);
        await shots(ctx, host, 'reading-passage'); await zoom(ctx, host, 'reading-passage', `${READ} .markdown-preview-sizer`, 0);
        await sweep('reading passage actions', `${READ} .orbit-comments-passage`);
        await host.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4, button: 'none' });
      } else ctx.note('Reading view showed no passage action');

      // ----- 14. Orbit Identity's dialogs, each alone in the vault window, with the order of its footer.
      const footers = {};
      const footerOrder = () => [...document.querySelectorAll('.modal-container .modal .orbit-ui-modal-footer')].map(footer => [...footer.children]
        .filter(node => node.classList.contains('orbit-ui-spacer') || node.getClientRects().length)
        .map(node => node.classList.contains('orbit-ui-spacer') ? 'spacer' : node.matches('button') ? (node.classList.contains('mod-primary') ? 'primary' : node.classList.contains('mod-quiet') ? 'quiet' : 'secondary') : 'text').join(' '));
      const dialog = async (name, open, arg, ready = '.modal-container .modal', tries = 20) => {
        await closeAll(host);
        await host.eval(open, arg);
        if (!await until(() => host.eval(selector => [...document.querySelectorAll(selector)].some(node => node.getClientRects().length), ready), tries, 300)) { ctx.note(`${name} did not open`); return false; }
        await sleep(500);
        await shots(ctx, host, name);
        await sweep(name, '.modal-container .modal');
        footers[name] = await host.eval(footerOrder);
        return true;
      };
      const identity = 'orbit-identity';
      await dialog('identity-overview', id => window.app.plugins.plugins[id].openOverview(), identity);
      if (await dialog('member-card', id => window.app.plugins.plugins[id].openMemberCard(), identity)) {
        // maint has no earlier alias, so the section 历史别名 is drawn once with a stand-in one (nothing is written); its
        // heading must keep the section's spacing and divider below the alias field's hint.
        hooks.aliases = await host.eval(() => {
          const modal = [...(window.app.plugins.plugins['orbit-identity'].dialogs || [])].find(item => typeof item.renderAliases === 'function');
          if (!modal) return null;
          modal.renderAliases({ values: { label: 'maint', aliases: ['maint', '旧名字'] } });
          const help = [...modal.contentEl.querySelectorAll('.orbit-identity-field .orbit-ui-field-help')].at(-1), title = modal.aliasesEl.querySelector('.orbit-ui-modal-section-title');
          if (!help || !title) return { help: Boolean(help), title: Boolean(title) };
          const style = getComputedStyle(title.closest('.orbit-ui-modal-section'));
          return { gap: Math.round(title.getBoundingClientRect().top - help.getBoundingClientRect().bottom), divider: style.borderTopStyle !== 'none' && parseFloat(style.borderTopWidth) > 0 };
        });
        await sleep(200); await shots(ctx, host, 'member-card-aliases');
      }
      if (await dialog('new-note', id => window.app.plugins.plugins[id].openNewNote(), identity)) hooks.newNote = await host.eval(() => [...document.querySelectorAll('.modal-container [data-field]')].map(node => node.dataset.field));
      await dialog('member-profile', id => window.app.plugins.plugins[id].openMemberProfile('maint'), identity);
      if (await dialog('document-policy', path => window.app.plugins.plugins['orbit-identity'].openDocumentPolicy(window.app.vault.getAbstractFileByPath(path)), THREAD_NOTE, '.modal-container .orbit-identity-priority')) {
        hooks.policy = await host.eval(() => [...document.querySelectorAll('.modal-container [data-field]')].map(node => node.dataset.field));
      }
      if (await dialog('owners-dialog', path => window.app.plugins.plugins['orbit-identity'].access.openDialog(path), `${FOLDER}/`, '.modal-container .orbit-access-dialog [data-tab]')) {
        hooks.owners = await host.eval(() => {
          const modal = document.querySelector('.modal-container .orbit-access-dialog'), tabs = modal.querySelector('.orbit-ui-segmented[data-group="tab"]'), page = tabs?.nextElementSibling;
          return { tabs: [...document.querySelectorAll('.modal-container [data-tab]')].map(node => node.dataset.tab), fields: [...document.querySelectorAll('.modal-container [data-field]')].map(node => node.dataset.field),
            // The tabs sit on the divider of the page below with the kit's section gap, and the page has one notice.
            gap: tabs && page ? Math.round(page.getBoundingClientRect().top - tabs.getBoundingClientRect().bottom) : null, sectionGap: page ? parseFloat(getComputedStyle(page).marginTop) : null,
            notices: page ? [...page.querySelectorAll(':scope > div.orbit-ui-meta')].map(node => node.textContent.trim()) : [],
            enforce: Boolean(window.app.plugins.plugins['orbit-identity'].access?.state?.enforce),
            honest: Boolean(modal.querySelector('.orbit-access-honest')), choose: Boolean(modal.querySelector('button[data-action="choose-owners"] svg')) };
        });
        await click(host, '.modal-container [data-tab="history"]');
        await sleep(1200);
        await shots(ctx, host, 'owners-history'); await sweep('owners history', '.modal-container .modal');
        hooks.owners.history = await host.eval(() => document.querySelector('.modal-container [data-tab="history"]')?.getAttribute('aria-checked'));
      }
      if (await dialog('guide', () => window.app.commands.executeCommandById('orbit-identity:open-guide'), null, '.modal-container .orbit-guide-step')) {
        hooks.guide = await host.eval(() => ({ steps: [...document.querySelectorAll('.modal-container .orbit-guide-step')].map(node => node.dataset.step),
          actions: [...document.querySelectorAll('.modal-container .orbit-guide [data-action]')].map(node => node.dataset.action),
          close: document.querySelector('.modal-container .orbit-guide [data-action="close"]')?.textContent.trim() || '' }));
      }
      await dialog('normalize-report', () => window.app.commands.executeCommandById('orbit-identity:normalize-all-document-properties'), null, '.modal-container .orbit-ui-modal-footer', 80);
      await dialog('maintenance-report', () => window.app.commands.executeCommandById('orbit-identity:rebuild-caches'), null, '.modal-container .orbit-ui-modal-footer', 80);
      await closeAll(host);
      // The owners bar shows only to members who may not edit a note; maint may edit everything, so it is drawn once with a
      // stand-in verdict (bob in charge, not enforced) and redrawn from the real rules afterwards.
      await host.eval(async path => { const leaf = window.app.workspace.getLeaf(false); await leaf.openFile(window.app.vault.getAbstractFileByPath(path), { state: { mode: 'source' } }); return true; }, THREAD_NOTE);
      await sleep(400);
      hooks.bar = await host.eval(() => {
        const plugin = window.app.plugins.plugins['orbit-identity'], view = window.app.workspace.getLeaf(false).view;
        plugin.access.decorate(view, { ok: false, reason: 'folder', owners: ['bob'], enforced: false });
        const bar = view.containerEl.querySelector('.orbit-access-bar');
        return bar ? { ask: Boolean(bar.querySelector('button.orbit-ui-btn[data-action="ask"]')), permissions: Boolean(bar.querySelector('button.orbit-ui-btn[data-action="permissions"]')) } : null;
      });
      if (hooks.bar) { await shots(ctx, host, 'owners-bar'); await zoom(ctx, host, 'owners-bar', '.workspace-leaf.mod-active .orbit-access-bar', 0); await sweep('owners bar', '.workspace-leaf.mod-active .orbit-access-bar'); }
      await host.eval(() => { window.app.plugins.plugins['orbit-identity'].access.refreshViews(); return true; });

      // ----- 15. Orbit Split View: each pane's 新建 carries data-action="new".
      hooks.splitNew = await host.eval(() => document.querySelectorAll('.split-explorer-action[data-action="new"]').length);

      // ----- 16. Orbit Sync's status panel (its command). A maintainer has no held changes, so for this one drawing the
      // panel's status gains two stand-in held changes and two held deletions (nothing is written; the real status comes
      // back before anything else draws). Discard my change opens its confirmation, which Cancel leaves (nothing goes).
      await closeAll(host);
      const syncOpened = await host.eval(() => {
        const plugin = window.app.plugins.plugins['orbit-sync'];
        if (!plugin?.statusInfo) return false;
        const real = plugin.statusInfo;
        plugin.statusInfo = function () {
          const info = real.call(this), since = Date.now() - 3600000;
          return { ...info, heldTotal: 2, heldAccess: [{ path: '产品与研发/界面扫查/需求说明.md', action: 'edit', reason: 'rules', owners: ['bob'], since },
            { path: '产品与研发/界面扫查/发布说明.md', action: 'delete', reason: 'rules', owners: ['bob'], since }], heldDeletes: { count: 2, paths: ['产品与研发/旧页面.md', '产品与研发/旧草稿.md'] } };
        };
        try { window.app.commands.executeCommandById('orbit-sync:open-status'); } finally { plugin.statusInfo = real; }
        // The panel redraws on every sync event unless the focus is inside it: the focus keeps this drawing.
        document.querySelector('.modal-container .orbit-sync-panel button')?.focus();
        return true;
      });
      if (syncOpened && await waitFor(host, '.modal-container .orbit-sync-panel')) {
        await sleep(400);
        hooks.sync = await host.eval(() => { const panel = document.querySelector('.modal-container .orbit-sync-panel'), actions = [...panel.querySelectorAll('button[data-action]')].map(node => node.dataset.action);
          return { actions, primary: panel.querySelector('.orbit-ui-modal-footer > button.mod-primary')?.dataset.action || '' }; });
        await shots(ctx, host, 'sync-panel'); await sweep('sync panel', '.modal-container .orbit-sync-panel');
        footers['sync-panel'] = await host.eval(footerOrder);
        await click(host, '.modal-container .orbit-sync-panel button[data-action="discard"]');
        if (await waitFor(host, '.modal-container .orbit-sync-discard')) {
          await sleep(300);
          hooks.discard = await host.eval(() => [...document.querySelectorAll('.modal-container .orbit-sync-discard button[data-action]')].map(node => node.dataset.action));
          await shots(ctx, host, 'sync-discard'); await sweep('sync discard', '.modal-container .orbit-sync-discard');
          footers['sync-discard'] = [await host.eval(() => [...document.querySelectorAll('.modal-container .orbit-sync-discard .orbit-ui-modal-footer > *')]
            .map(node => node.classList.contains('orbit-ui-spacer') ? 'spacer' : node.classList.contains('mod-primary') ? 'primary' : node.classList.contains('mod-quiet') ? 'quiet' : 'secondary').join(' '))];
          await click(host, '.modal-container .orbit-sync-discard button[data-action="keep"]'); await sleep(300);
        } else ctx.note('Discard my change opened no confirmation');
      } else ctx.note('the sync panel did not open');
      await closeAll(host);

      // ----- Checks.
      ctx.check('every button in the swept dialogs and views carries a kit class or is a listed exception', totals.buttons > 0 && totals.offenders.length === 0,
        { buttons: totals.buttons, kit: totals.kit, excepted: totals.excepted, offenders: totals.offenders.slice(0, 12) });
      const heights = Object.keys(totals.heights).map(Number);
      ctx.check('one-line kit buttons outside threads are 24, 28 or 32 px high', heights.length > 0 && heights.every(height => [24, 28, 32].includes(height)), totals.heights);
      const threadHeights = Object.keys(totals.threadHeights).map(Number);
      ctx.check('one-line kit buttons in threads (a decision, a note\'s margin, the comment popover) are 24, 28 or 32 px high, now that Orbit Comments no longer resizes them',
        threadHeights.length > 0 && threadHeights.every(height => [24, 28, 32].includes(height)), totals.threadHeights);
      ctx.note(`kit buttons in the Board's task thread (the Board's own stylesheet): ${JSON.stringify(totals.boardHeights)}`);
      ctx.check('the decision card\'s vote button has data-action="vote"', hooks.vote === true, hooks.vote);
      ctx.check('the decision dialog\'s options have data-option', Array.isArray(hooks.options) && hooks.options.length >= 3 && hooks.options.includes('option-1'), hooks.options);
      ctx.check('the delete arms as a red fill on the first click and disarms when left', hooks.delete?.armed && hooks.delete.primary && hooks.delete.danger && hooks.disarmed === true, { ...hooks.delete, disarmed: hooks.disarmed });
      ctx.check('a decision thread draws its toggle, reaction totals, folded replies, Show more and Undo as kit controls, with data-action="reply"',
        hooks.thread?.toggle && hooks.thread.reactions >= 1 && hooks.thread.replies >= 1 && hooks.thread.more >= 1 && hooks.thread.reply >= 1 && hooks.undo >= 1, { ...hooks.thread, undo: hooks.undo });
      ctx.check('the thread opens in a note\'s margin, beside the decision dialog and the Board\'s task dialog', hooks.margin >= 1, hooks.margin ?? 'not shown');
      ctx.check('the comment popover\'s close button is a quiet kit button and closes the popover', hooks.popover?.quiet === true && hooks.popoverClosed === true, { ...hooks.popover, closed: hooks.popoverClosed });
      ctx.check('the reminders dialog draws Open item and Acknowledge as small kit buttons (secondary, then quiet)', hooks.reminders?.rows >= 1 && hooks.reminders.buttons.length === 2
        && hooks.reminders.buttons.every(name => /\borbit-ui-btn\b/.test(name) && /\bmod-small\b/.test(name)) && !/\bmod-quiet\b/.test(hooks.reminders.buttons[0]) && /\bmod-quiet\b/.test(hooks.reminders.buttons[1]), hooks.reminders);
      ctx.check('the Orbit Board view of a Base draws on the kit: rows with the state in words and the note\'s button, or the kit\'s empty state when no task note sits in the store\'s tasks folder',
        hooks.bases?.rows >= 1 ? Boolean(hooks.bases.chip) && hooks.bases.open : Boolean(hooks.bases?.empty), hooks.bases);
      ctx.check('New decision names its fields with data-field', ['title', 'options', 'mode', 'deadline', 'priority', 'quorum', 'permission'].every(name => hooks.createFields?.includes(name)), hooks.createFields);
      ctx.check('the quick vote\'s primary button carries its shortcut as the kit\'s hint', hooks.kbd === true, hooks.kbd);
      ctx.check('Connect GitHub has data-source on its rows (token, gh, git)', JSON.stringify(hooks.sources) === JSON.stringify(['token', 'gh', 'git']), hooks.sources);
      ctx.check('the projects view has data-tab, data-scope and the filter field', hooks.projects?.tabs?.join() === 'pulls,issues,published' && hooks.projects?.scope?.join() === 'mine,everyone' && hooks.projects?.filter, hooks.projects);
      // Phase B.
      ctx.check('the margin\'s header has the kit\'s segmented 未解决 / 全部 and kit icon buttons, and a note carries data-topic-id',
        hooks.marginHeader?.segmented === 2 && hooks.marginHeader.tools >= 2 && hooks.topic === true, { ...hooks.marginHeader, topic: hooks.topic });
      ctx.check('a new comment\'s draft has Cancel (quiet) and Send (primary) as small kit buttons', Array.isArray(hooks.draft) && hooks.draft.length === 2
        && /\bmod-quiet\b/.test(hooks.draft[0]) && /\bmod-primary\b/.test(hooks.draft[1]) && hooks.draft.every(name => /\borbit-ui-btn\b/.test(name) && /\bmod-small\b/.test(name)), hooks.draft);
      ctx.check('the folded margin\'s chip is named by aria-label', typeof hooks.chip === 'string' && hooks.chip.length > 0, hooks.chip);
      ctx.check('the selection action is the kit\'s primary button', /\borbit-ui-btn\b/.test(hooks.selection || '') && /\bmod-primary\b/.test(hooks.selection || ''), hooks.selection);
      const reading = hooks.reading, same = (a, b) => Object.keys(a || {}).every(key => a[key] === null || Math.abs(a[key] - b[key]) <= 1);
      ctx.check('in Reading view the passage action moves nothing: the table, the code block and the card keep the places they have without it',
        Boolean(reading?.now?.tops?.table !== null && reading?.now?.tops?.code !== null) && same(reading.now.tops, reading.none.tops), reading && { now: reading.now.tops, without: reading.none.tops });
      ctx.check('the earlier float pushed them down (the fault this phase fixes), and the action is a small kit icon button inside its section',
        Boolean(reading) && Object.keys(reading.none.tops).some(key => reading.none.tops[key] !== null && reading.old.tops[key] - reading.none.tops[key] >= 20) && /\borbit-ui-icon-btn\b/.test(reading.kit) && reading.now.button?.bottom === 0,
        reading && { float: reading.old.tops, without: reading.none.tops, button: { now: reading.now.button, float: reading.old.button } });
      const footerRule = /^((text|quiet|secondary) )*spacer( (quiet|secondary))*( primary)?$/;
      ctx.check('Identity\'s and Orbit Sync\'s dialog footers: quiet and secondary actions on the left, then a spacer, Cancel or Close and the primary action on the right',
        Object.keys(footers).length >= 8 && Object.values(footers).every(list => list.length && list.every(order => footerRule.test(order))), footers);
      ctx.check('New note and the document dialog name their fields with data-field', ['title', 'folder', 'authors'].every(name => hooks.newNote?.includes(name)) && ['priority', 'permission', 'editors'].every(name => hooks.policy?.includes(name)), { newNote: hooks.newNote, policy: hooks.policy });
      ctx.check('the owners dialog has data-tab on its two tabs, which switch, and data-field on its lines',
        hooks.owners?.tabs?.join() === 'rules,history' && hooks.owners.history === 'true' && ['owners', 'editors', 'duty'].every(name => hooks.owners.fields.includes(name)), hooks.owners);
      // Fixes after the guide shots.
      ctx.check('the owners dialog\'s tabs sit on the divider of the page below with the kit\'s section gap (no extra 30 px)',
        typeof hooks.owners?.gap === 'number' && Math.abs(hooks.owners.gap - hooks.owners.sectionGap) <= 1, { gap: hooks.owners?.gap, sectionGap: hooks.owners?.sectionGap });
      const notice = hooks.owners?.notices?.[0] || '';
      ctx.check('the owners dialog shows one notice (shown only, and what would hold once enforced; or what holds) and keeps its confidentiality line',
        hooks.owners?.notices?.length === 1 && (hooks.owners.enforce ? /已启用/.test(notice) && !/只显示/.test(notice) : /只显示/.test(notice) && /团队启用后/.test(notice)) && hooks.owners.honest === true,
        { notices: hooks.owners?.notices, enforce: hooks.owners?.enforce, honest: hooks.owners?.honest });
      ctx.check('the rule editor\'s 选择 is a button with its icon, not a word beside 无', hooks.owners?.choose === true, hooks.owners?.choose);
      ctx.check('the member card\'s 历史别名 keeps the section spacing and divider below the alias field', hooks.aliases?.divider === true && hooks.aliases.gap >= 24, hooks.aliases);
      ctx.check('Orbit Projects writes its relative times as the suite does (2 分钟前, not 2分钟前)',
        (hooks.times || []).length >= 2 && hooks.times.every(text => !/\d(秒|分钟|小时|天|周|个月|年)/.test(text)), hooks.times);
      ctx.check('an item\'s Checks, Files and each file are the kit\'s disclosures, not the browser\'s plain ▶', (hooks.disclosures || []).length >= 2 && hooks.disclosures.every(Boolean), hooks.disclosures);
      ctx.check('the owners bar\'s 申请编辑 and 负责人与权限 carry data-action', hooks.bar?.ask === true && hooks.bar.permissions === true, hooks.bar);
      ctx.check('the getting started guide has data-step on its steps and data-action on its buttons, and its closing button reads 关闭指南',
        (hooks.guide?.steps || []).includes('identity') && (hooks.guide.actions || []).includes('close') && hooks.guide.actions.includes('identity') && hooks.guide.close === '关闭指南', hooks.guide);
      ctx.check('Orbit Split View\'s 新建 buttons carry data-action="new"', hooks.splitNew >= 1, hooks.splitNew);
      ctx.check('Orbit Sync\'s panel: 暂停 and 立即同步 carry data-action (pause, sync-now), Sync now is the primary action, and the held changes and deletions carry theirs',
        hooks.sync?.primary === 'sync-now' && ['pause', 'sync-now', 'ask', 'restore', 'discard', 'discard-all', 'restore-deletions', 'confirm-deletions'].every(name => hooks.sync.actions.includes(name)), hooks.sync);
      ctx.check('the discard confirmation keeps the change on Cancel (data-action="keep") and has its red confirmation on the right',
        JSON.stringify(hooks.discard) === JSON.stringify(['keep', 'confirm-discard']) && footers['sync-discard']?.[0] === 'spacer quiet primary', { actions: hooks.discard, footer: footers['sync-discard'] });
      const errors = host.consoleErrors.filter(text => /ui-kit|orbit-ui|orbit-decisions|orbit-projects|orbit-comments|orbit-identity|orbit-access|discussion|diagrams|reminder|bases|comment-panel|popover|guide/i.test(text));
      ctx.check('no console error from the swept surfaces', errors.length === 0, errors.slice(0, 3));
      ctx.note(`exceptions: ${Object.entries(totals.excepted).map(([name, count]) => `${name} ×${count} (${EXCEPTIONS[name]})`).join('; ')}`);
    } finally {
      await closeAll(host).catch(() => {});
      await theme(host, darkBefore).catch(() => {});
      await host.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await mock.close?.();
    }
  },
};
