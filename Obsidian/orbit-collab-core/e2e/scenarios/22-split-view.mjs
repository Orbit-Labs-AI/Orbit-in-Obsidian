// Orbit Split View, rounds Feature 11 (0.1.0-dev.5) and Feature 12 (0.1.0-dev.6): new items land in the folder chosen last
// in a pane, members never create at the vault root or in a protected path (through the panes and through Obsidian's New
// folder command), the Agent pane starts folded without changing a stored pane size, the history is written in the
// collaboration store, a folder row's tooltip names its owners also when they come from a folder above, and the 待审阅
// switch counts and lists exactly the pages that wait for the member's review, as
// Orbit Board's Reviews tab decides, following review steps, moves and sync within a second or two. A new request for
// review puts an approved page back to 待审阅 in a new round when a member who may edit it asks, and refuses one who may
// not. The scenario calls the functions that the row's buttons and the menus call (createItem, createAbstractFile,
// saveSnapshot) and clicks rows and buttons with synthetic events on the real lists.
// Internal methods are feature-detected: a renamed one makes the scenario BLOCKED, not a false pass.
import { commitOld, exists, notifyList, notifyRefresh, readDisk, sleep, syncNow, waitSynced } from '../lib.mjs';

const UPPER = 'file-explorer', MIDDLE = 'split-explorer-middle', AGENT = 'split-explorer-agent';
const PROJECT = '产品与研发/示例项目', CHOSEN = `${PROJECT}/设计`, OPENED = '公司/会议记录/2026-11-01-周会.md';
const WAITING = [`${PROJECT}/迭代记录/2026-11-01-Feature 1.md`, `${PROJECT}/Agent 调研/2026-11-02-竞品调研.md`];
const ADR = `${PROJECT}/迭代记录/2026-10-20-ADR 存储格式.md`;

// The children of a folder ('' for the vault root): { files, folders } as vault paths.
const children = (host, path) => host.eval(path => {
  const folder = path ? window.app.vault.getAbstractFileByPath(path) : window.app.vault.getRoot();
  const list = folder?.children ?? [];
  return { files: list.filter(item => !item.children).map(item => item.path).sort(), folders: list.filter(item => item.children).map(item => item.path).sort() };
}, path);
const added = (before, after) => ({ files: after.files.filter(path => !before.files.includes(path)), folders: after.folders.filter(path => !before.folders.includes(path)) });
// Whether the plugin offers the internals this scenario drives.
const internals = host => host.eval(() => {
  const plugin = window.app.plugins.plugins['orbit-split-explorer'];
  const names = ['createItem', 'setReview', 'reviewCount', 'reviewPages', 'modeOf', 'setMode', 'createRefusal', 'saveSnapshot', 'setScope', 'targetFolder'];
  return plugin ? names.filter(name => typeof plugin[name] !== 'function') : ['the plugin'];
});
// Clicks the row of `path` in a pane's list (the capture listener that chooses the pane's folder sees it), opening the
// folders on the way first.
const clickRow = (host, type, path) => host.eval(async (type, path) => {
  const view = window.app.workspace.getLeavesOfType(type)[0]?.view;
  if (!view) return { error: `no ${type} view` };
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) await view.fileItems?.[parts.slice(0, i).join('/')]?.setCollapsed?.(false);
  await new Promise(r => setTimeout(r, 400));
  const row = view.containerEl.querySelector(`.nav-folder-title[data-path="${CSS.escape(path)}"], .nav-file-title[data-path="${CSS.escape(path)}"]`);
  if (!row) return { error: `no row for ${path}` };
  row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 500));
  return { ok: true };
}, type, path);
async function until(test, tries = 20, delay = 1000) {
  let last;
  for (let i = 0; i < tries; i++) { last = await test(); if (last) return last; await sleep(delay); }
  return last;
}

// The pages of the 待审阅 checks (synthetic), committed by maint: whom each waits for is in its comment.
const REVIEW = {
  plain: '知识与指南/审阅测试/普通页面.md',          // upper pane, an ordinary page with two reviewers: bob and maint
  root: '审阅测试（根目录）.md',                     // upper pane (a page at the vault root): bob
  other: '公司/审阅测试/给 maint 的页面.md',         // upper pane: maint only
  revise: '产品与研发/审阅测试/需修改的页面.md',      // middle pane, changes requested in round 2: its author bob
  approved: '产品与研发/审阅测试/已通过的页面.md',    // middle pane, approved: nobody
  agent: '产品与研发/审阅测试/智能体区的页面.md',     // middle pane, in the Agent section (workspace: agent): bob
  round: '市场与增长/审阅测试/两轮审阅.md',          // middle pane, pending: bob; later changes requested, then revised
  archived: 'Archive/审阅测试/归档的页面.md',       // archived: Identity reviews it nowhere
};
const BULK = Array.from({ length: 36 }, (_, at) => `市场与增长/批量审阅/页面 ${String(at + 1).padStart(2, '0')}.md`);   // middle pane: bob
// A synthetic agent page for review: its reviewers and authors, the declared state and round, and further lines.
const reviewPage = ({ reviewers, authors = [], status = 'review', review = '', round = 0, more = [] }) => ['---', 'added: 2026-11-11',
  'updated: 2026-11-11', `Author: [${authors.join(', ')}]`, 'Agent:', '  - e2e:synthetic', 'origin: agent', ...(status ? [`status: ${status}`] : []),
  `orbit_reviewers: [${reviewers.join(', ')}]`, ...(review ? [`orbit_review: ${review}`] : []), ...(round ? [`orbit_review_round: ${round}`] : []),
  ...more, '---', '', '> [!danger] Agent 撰写 · 合成的审阅页面', '', '用于端到端测试的合成内容。', ''].join('\n');
const REVIEW_FILES = {
  [REVIEW.plain]: reviewPage({ reviewers: ['bob', 'maint'], authors: ['maint'] }),
  [REVIEW.root]: reviewPage({ reviewers: ['bob'] }),
  [REVIEW.other]: reviewPage({ reviewers: ['maint'], authors: ['bob'] }),
  [REVIEW.revise]: reviewPage({ reviewers: ['maint'], authors: ['bob'], review: 'changes-requested', round: 2 }),
  [REVIEW.approved]: reviewPage({ reviewers: ['bob'], status: '', review: 'approved' }),
  [REVIEW.agent]: reviewPage({ reviewers: ['bob'], more: ['workspace: agent'] }),
  [REVIEW.round]: reviewPage({ reviewers: ['bob'], authors: ['maint'] }),
  [REVIEW.archived]: reviewPage({ reviewers: ['bob'] }),
  ...Object.fromEntries(BULK.map(path => [path, reviewPage({ reviewers: ['bob'] })])),
};
// What 待审阅 says on a device, per Human pane: its count and pages ([path, state, round]), and what a person sees: the
// badge on the button and, while the list is open, its rows.
const reviewState = host => host.eval(types => {
  const plugin = window.app.plugins.plugins['orbit-split-explorer'], out = {};
  for (const [pane, type] of [['upper', types[0]], ['middle', types[1]]]) {
    const view = window.app.workspace.getLeavesOfType(type)[0]?.view;
    const pages = view ? plugin.reviewPages(pane).map(page => [page.file.path, page.state, page.round]) : [];
    const list = view?.containerEl.querySelector('.split-explorer-review-list');
    out[pane] = { count: view ? plugin.reviewCount(view) : null, paths: pages.map(([path]) => path), pages,
      badge: view?.containerEl.querySelector('.split-explorer-review-button')?.dataset.count ?? null,
      rows: list ? [...list.querySelectorAll('.split-explorer-review-row')].map(row => row.dataset.path) : null };
  }
  return out;
}, [UPPER, MIDDLE]);
// Whether a pane shows a page: in its open list, else among the pages its badge counts.
const sees = (s, pane, path) => (s[pane].rows ?? s[pane].paths).includes(path);
// Whether what both panes show is current: each badge says the count, and an open list holds exactly the counted pages.
const current = s => ['upper', 'middle'].every(pane => s[pane].badge === (s[pane].count ? String(s[pane].count) : '')
  && (s[pane].rows === null || JSON.stringify(s[pane].rows) === JSON.stringify(s[pane].paths)));
// Polls a device's 待审阅 state every 100 ms until `test` holds: { state, ms } with the time since `since`, ms null on timeout.
async function settles(host, test, since = Date.now(), timeout = 10000) {
  let state;
  while (Date.now() - since < timeout) {
    state = await reviewState(host);
    if (test(state)) return { state, ms: Date.now() - since };
    await sleep(100);
  }
  return { state, ms: null };
}
// What Orbit Board's Reviews tab says waits for the device's member: its tab count, and the pages "Related to me" lists,
// those inside the Human panes' folders (paths) and the others (outside).
const boardReviews = host => host.eval(async () => {
  const board = window.app.plugins.plugins['orbit-board'];
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view ?? await board?.openBoard?.();
  const reviews = window.app.plugins.plugins['orbit-identity']?.api?.reviews;
  if (typeof view?.reviewCount !== 'function' || typeof view.reviewMatches !== 'function' || !reviews) return null;
  const snapshot = view.plugin.snapshot(), folders = window.app.plugins.plugins['orbit-split-explorer'].api.paneFolders?.();
  const panes = new Set([...(folders?.upper ?? []), ...(folders?.middle ?? [])]);
  const inPanes = path => !path.includes('/') || panes.has(path.split('/')[0]);
  const waiting = reviews.list().filter(row => view.reviewMatches(row, snapshot, '@me', '')).map(row => row.path);
  return { count: view.reviewCount(snapshot), paths: waiting.filter(inPanes).sort(), outside: waiting.filter(path => !inPanes(path)) };
});
// A review step through Identity's review service, as Board's and the trajectory's buttons take it.
const reviewStep = (host, path, to, expected) => host.eval(async (path, to, expected) => {
  try { await window.app.plugins.plugins['orbit-identity'].api.reviews.transition(path, to, { expected }); return { ok: true }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, path, to, expected);
// A pane's tree as the reader sees it: scroll position, the first row in view, open folders, the two other switches and
// the row the keyboard chose.
const treeState = (host, type) => host.eval(type => {
  const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType(type)[0]?.view, list = view?.navFileContainerEl;
  if (!list) return null;
  const top = list.getBoundingClientRect().top;
  const anchor = [...list.querySelectorAll('.tree-item-self[data-path]')].find(row => row.getBoundingClientRect().bottom > top)?.dataset.path ?? null;
  return { scroll: list.scrollTop, shown: getComputedStyle(list).display !== 'none', anchor, focused: view.tree?.focusedItem?.file?.path ?? null,
    open: Object.values(view.fileItems ?? {}).filter(item => item.file?.children && item.collapsed === false).map(item => item.file.path).sort(),
    record: Boolean(plugin.modeOf(view).record), audit: Boolean(plugin.modeOf(view).audit) };
}, type);
// A pane's 待审阅 list as drawn: its rows (all of them once `all` scrolled it to the end) with their chips, and its chrome.
const reviewList = (host, type, all = false) => host.eval(async (type, all) => {
  const view = window.app.workspace.getLeavesOfType(type)[0]?.view, list = view?.containerEl.querySelector('.split-explorer-review-list');
  const button = view?.containerEl.querySelector('.split-explorer-review-button');
  const rows = () => [...(list?.querySelectorAll('.split-explorer-review-row') ?? [])];
  const drawn = rows().length;
  for (let i = 0; all && list && i < 8 && list.querySelector('.split-explorer-review-more'); i++) { list.scrollTop = list.scrollHeight; await new Promise(r => setTimeout(r, 400)); }
  if (list) list.scrollTop = 0;
  return { open: Boolean(list), drawn, paths: rows().map(row => row.dataset.path), empty: list?.querySelector('.split-explorer-review-empty')?.textContent ?? null,
    chips: Object.fromEntries(rows().map(row => [row.dataset.path, row.querySelector('.split-explorer-review-chip')?.textContent ?? ''])),
    active: rows().filter(row => row.classList.contains('is-active')).map(row => row.dataset.path),
    folders: list ? list.querySelectorAll('.nav-folder, .nav-folder-title, .nav-file-title').length : null,
    treeHidden: view ? getComputedStyle(view.navFileContainerEl).display === 'none' : null,
    badge: button?.dataset.count ?? null, pressed: button?.getAttribute('aria-pressed') ?? null, hidden: button?.classList.contains('split-explorer-hidden') ?? null,
    modes: [...(view?.containerEl.querySelectorAll('.split-explorer-mode-button') ?? [])].map(el => [el.dataset.kind, el.getAttribute('aria-disabled')]) };
}, type, all);
// Clicks a pane's 待审阅 button as a person does.
const clickReview = (host, type) => host.eval(async type => {
  window.app.workspace.getLeavesOfType(type)[0]?.view?.containerEl.querySelector('.split-explorer-review-button')?.click();
  await new Promise(r => setTimeout(r, 500));
  return true;
}, type);

export default {
  name: 'split-view', title: 'Split View: new items where the member acts, member guard, Agent pane folded, history in the store, 待审阅 counts and lists what waits', devices: ['maint', 'bob1'], fixture: 'teamhub', timeout: 900000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    await waitSynced(maint); await waitSynced(bob);
    const missing = [...await internals(maint), ...await internals(bob)];
    ctx.require(missing.length === 0, `Orbit Split View lacks ${missing.join(', ')}`);
    ctx.require(await maint.eval(type => window.app.workspace.getLeavesOfType(type).length === 1, MIDDLE), 'the middle pane is not open on maint');

    // 1. New note from the middle pane's row lands in the folder clicked last there, also after a note was opened from
    //    the upper pane. The middle pane shows 产品与研发 (its first folder).
    ctx.check('the middle pane shows 产品与研发', await maint.eval(type => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType(type)[0].view;
      if (plugin.targetFolder('middle')?.path !== '产品与研发') plugin.setScope(view, '产品与研发');
      return plugin.targetFolder('middle')?.path === '产品与研发';
    }, MIDDLE));
    const clicked = await clickRow(maint, MIDDLE, CHOSEN);
    ctx.check('clicked the folder row in the middle pane', clicked.ok, clicked);
    const opened = await clickRow(maint, UPPER, OPENED);
    ctx.check('opened a note from the upper pane', opened.ok, opened);
    await maint.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); if (file) await window.app.workspace.getLeaf(false).openFile(file, { active: true }); return true; }, OPENED);
    const beforeNote = await children(maint, CHOSEN);
    await maint.eval(type => { const view = window.app.workspace.getLeavesOfType(type)[0].view; window.app.plugins.plugins['orbit-split-explorer'].createItem(view, 'file'); return true; }, MIDDLE);
    const note = await until(async () => { const diff = added(beforeNote, await children(maint, CHOSEN)); return diff.files.length ? diff : null; }, 10);
    ctx.check('New note from the middle pane landed in the folder clicked there', Boolean(note?.files.length), note);
    ctx.check('it did not land next to the note opened in the upper pane', (await children(maint, '公司/会议记录')).files.length === 1);
    await ctx.shot(maint, 'new-note-in-chosen-folder');

    // 2. New folder from the empty area's menu (Obsidian passes the vault root) of a pane that shows one folder lands in
    //    that folder. Right-clicking the empty area resets the pane's folder; the scenario resets it the same way.
    const beforeFolder = await children(maint, '产品与研发');
    const rootBefore = await children(maint, '');
    await maint.eval(async type => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType(type)[0].view;
      delete plugin.targets?.middle;
      await view.createAbstractFile('folder', window.app.vault.getRoot(), false);
      return true;
    }, MIDDLE);
    const folder = await until(async () => { const diff = added(beforeFolder, await children(maint, '产品与研发')); return diff.folders.length ? diff : null; }, 10);
    ctx.check('New folder from the empty area landed in the pane\'s folder', Boolean(folder?.folders.length), folder);
    ctx.check('and not at the vault root', added(rootBefore, await children(maint, '')).folders.length === 0);

    // 3. bob, a member, never creates at the vault root or inside Guides/: through a pane and through Obsidian's command.
    const bobRoot = await children(bob, ''), bobGuides = await children(bob, 'Guides');
    const refusals = await bob.eval(() => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'];
      const guides = window.app.vault.getAbstractFileByPath('Guides');
      return { root: plugin.createRefusal('folder', window.app.vault.getRoot(), 'human', { quiet: true }), guides: plugin.createRefusal('file', guides, 'agent', { quiet: true }) };
    });
    ctx.check('bob may not create at the vault root (top)', refusals.root === 'top', refusals);
    ctx.check('bob may not create inside Guides/ (protected)', refusals.guides === 'protected' || String(refusals.guides).startsWith('access:'), refusals);
    await bob.eval(async types => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], ws = window.app.workspace;
      const upper = ws.getLeavesOfType(types[0])[0]?.view, agent = ws.getLeavesOfType(types[1])[0]?.view;
      // The upper pane lists all of its folders: New folder from its empty area would ask for a folder, never use the root.
      if (upper) { plugin.setScope(upper, ''); await upper.createAbstractFile('folder', window.app.vault.getRoot(), false); }
      // Guides is listed in the Agent pane: its folder menu's New note passes the folder.
      const guides = window.app.vault.getAbstractFileByPath('Guides');
      if (agent && guides) await agent.createAbstractFile('file', guides, false);
      return true;
    }, [UPPER, AGENT]);
    await bob.eval(async path => { const file = window.app.vault.getAbstractFileByPath(path); if (file) await window.app.workspace.getLeaf(false).openFile(file, { active: true }); return true; }, OPENED);
    await bob.eval(() => { try { window.app.commands.executeCommandById('file-explorer:new-folder'); } catch {} return true; });
    await sleep(2000);
    const rootAfter = added(bobRoot, await children(bob, '')), guidesAfter = added(bobGuides, await children(bob, 'Guides'));
    ctx.check('bob created nothing at the vault root', rootAfter.folders.length === 0 && rootAfter.files.length === 0, rootAfter);
    ctx.check('bob created nothing inside Guides/', guidesAfter.folders.length === 0 && guidesAfter.files.length === 0, guidesAfter);
    await ctx.shot(bob, 'member-guard');

    // 4. The Agent pane starts folded on a fresh device, and folding stored no new pane size: the group keeps the
    //    dimension it had, which is the one remembered for unfolding.
    for (const [name, host] of [['maint', maint], ['bob1', bob]]) {
      const fold = await host.eval(type => {
        const leaf = window.app.workspace.getLeavesOfType(type)[0], group = leaf?.parent, plugin = window.app.plugins.plugins['orbit-split-explorer'];
        const siblings = (group?.parent?.children ?? []).map(child => child.dimension);
        return { folded: plugin.agentFolded, cls: Boolean(group?.containerEl?.classList.contains('split-explorer-pane-folded')),
          dimension: group?.dimension ?? null, kept: window.app.loadLocalStorage('split-explorer-agent-height'), key: window.app.loadLocalStorage('split-explorer-agent-folded'), siblings };
      }, AGENT);
      ctx.check(`${name}: the Agent pane started folded`, fold.folded === true && fold.cls, fold);
      ctx.check(`${name}: its stored dimension is the one remembered, unchanged by the fold`, fold.kept === null || Number(fold.kept) === fold.dimension, fold);
      ctx.check(`${name}: the sidebar's stored sizes still add up`, fold.siblings.every(Number.isFinite) ? Math.abs(fold.siblings.reduce((a, b) => a + b, 0) - 100) < 1 : true, fold.siblings);
    }

    // 5. The history is written in the store, not in .split-explorer-history/.
    const saved = await maint.eval(async () => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'];
      const ok = await plugin.saveSnapshot('e2e');
      return { ok, device: plugin.deviceId, month: new Date().toISOString().slice(0, 7) };
    });
    ctx.check('a split was saved in the history', saved.ok === true, saved);
    const file = `Collaboration/log/explorer/${saved.month}/${saved.device}.jsonl`;
    const text = await until(() => readDisk(ctx.device('maint'), file), 10);
    ctx.check('the history file is in Collaboration/log/explorer/', Boolean(text && text.includes('"e2e"')), file);
    ctx.check('no .split-explorer-history/ folder was written', !(await exists(ctx.device('maint'), '.split-explorer-history')));
    ctx.check('no list shows the history file', await maint.eval((types, path) => !types.some(type => window.app.workspace.getLeavesOfType(type)[0]?.view?.containerEl.querySelector(`[data-path="${CSS.escape(path)}"]`)), [UPPER, MIDDLE, AGENT], file));

    // 6. A folder row's tooltip names who is in charge there, also owners that a folder above names, as the pointer comes
    //    to the row. maint sets a rule on 产品与研发/ and one on its subfolder 设计/, reads the tooltips, and removes both.
    const tips = await maint.eval(async (type, parent, own, rows) => {
      const access = window.app.plugins.plugins['orbit-identity']?.api?.access;
      if (typeof access?.set !== 'function' || typeof access.effective !== 'function') return { missing: true };
      const view = window.app.workspace.getLeavesOfType(type)[0].view;
      const tip = path => {
        const row = view.containerEl.querySelector(`.nav-folder-title[data-path="${CSS.escape(path)}"]`);
        if (!row) return 'no row';
        row.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
        return row.getAttribute('aria-label');
      };
      await access.set(parent, { owners: ['maint'], editors: ['*'], duty: '示例职责' });
      await access.set(own, { owners: ['bob'], editors: ['*'] });
      await view.fileItems?.[rows[0]]?.setCollapsed?.(false);
      await new Promise(r => setTimeout(r, 800));
      const out = { inherited: tip(rows[0]), own: tip(rows[1]) };
      await access.remove(parent); await access.remove(own);
      await new Promise(r => setTimeout(r, 800));
      out.after = tip(rows[0]);
      return out;
    }, MIDDLE, '产品与研发/', `${CHOSEN}/`, [PROJECT, CHOSEN]);
    ctx.require(!tips.missing, 'Orbit Identity lacks api.access.set or api.access.effective');
    ctx.check('a folder without a rule of its own names the owners of the folder above, 继承自 that folder, and the duty',
      typeof tips.inherited === 'string' && tips.inherited.includes('@maint（继承自 产品与研发）') && tips.inherited.includes('示例职责'), tips);
    ctx.check('a folder with its own rule names its owners first, then those it inherits', typeof tips.own === 'string' && /^负责人：@bob；@maint（继承自 产品与研发）/.test(tips.own), tips);
    ctx.check('once the rules are gone the tooltip says nothing', tips.after === null, tips);

    // 7. 待审阅. maint commits pages for review into both Human panes; bob1 receives them by sync. The switch counts the
    //    pages that wait for the member, as Orbit Board's Reviews tab decides, whatever kind of page they are and wherever
    //    they lie in the pane's folders.
    await commitOld(maint, ctx.device('maint'), REVIEW_FILES, 'docs: synthetic pages for the 待审阅 switch', 10 * 60000);
    await syncNow(maint); await syncNow(bob);
    const mine = { upper: [REVIEW.root, REVIEW.plain], middle: [...WAITING, REVIEW.revise, REVIEW.agent, REVIEW.round, ...BULK] };
    const nobody = [REVIEW.other, REVIEW.approved, REVIEW.archived, ADR];
    const arrived = await settles(bob, s => mine.upper.every(path => s.upper.paths.includes(path)) && mine.middle.every(path => s.middle.paths.includes(path)), Date.now(), 60000);
    const first = arrived.state;
    ctx.check('bob1 counts the ordinary page and the page at the vault root in the upper pane', mine.upper.every(path => first.upper.paths.includes(path)), first.upper.paths);
    ctx.check('bob1 counts the log, the agent doc, the page bob must revise, the Agent-section page and the ordinary pages in the middle pane',
      mine.middle.every(path => first.middle.paths.includes(path)), { count: first.middle.count, missing: mine.middle.filter(path => !first.middle.paths.includes(path)) });
    ctx.check('each count is the number of pages its list shows', first.upper.count === first.upper.paths.length && first.middle.count === first.middle.paths.length,
      { upper: first.upper.count, middle: first.middle.count });
    const counted = [...first.upper.paths, ...first.middle.paths];
    ctx.check('pages that wait for maint only, are approved, archived or not under review are not counted', !nobody.some(path => counted.includes(path)), nobody.filter(path => counted.includes(path)));
    const board = await boardReviews(bob);
    ctx.require(board, 'Orbit Board lacks reviewCount or reviewMatches, or Identity its review service');
    ctx.check('the two counts add up to the Board\'s Reviews tab count on bob1', board.count === first.upper.count + first.middle.count && board.outside.length === 0,
      { board: board.count, upper: first.upper.count, middle: first.middle.count, outside: board.outside });
    ctx.check('the two lists hold exactly the pages the Board lists as waiting for bob', JSON.stringify(board.paths) === JSON.stringify([...counted].sort()),
      { onlyBoard: board.paths.filter(path => !counted.includes(path)), onlySplitView: counted.filter(path => !board.paths.includes(path)) });
    const maintFirst = (await settles(maint, s => s.upper.paths.includes(REVIEW.other), Date.now(), 30000)).state;
    ctx.check('on maint the switch counts the page that waits for maint, and the one with two reviewers', maintFirst.upper.paths.includes(REVIEW.other) && maintFirst.upper.paths.includes(REVIEW.plain), maintFirst.upper.paths);
    ctx.check('on maint it counts none of the pages that wait for bob only', ![REVIEW.root, REVIEW.agent, REVIEW.round, ...BULK].some(path => [...maintFirst.upper.paths, ...maintFirst.middle.paths].includes(path)), maintFirst.middle.paths);
    const maintBoard = await boardReviews(maint);
    if (maintBoard) ctx.check('on maint too the counts add up to the Board\'s', maintBoard.count === maintFirst.upper.count + maintFirst.middle.count, { board: maintBoard.count, upper: maintFirst.upper.count, middle: maintFirst.middle.count });

    // The middle pane as bob left it: all of its folders, logs shown, folders open, scrolled down.
    const OPEN = ['产品与研发', PROJECT, `${PROJECT}/迭代记录`, '市场与增长', '市场与增长/批量审阅'];
    await bob.eval(async (type, open) => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType(type)[0].view;
      plugin.setScope(view, '');
      if (!plugin.modeOf(view).record) plugin.setMode(view, 'record', true);
      for (const path of open) await view.fileItems?.[path]?.setCollapsed?.(false);
      await new Promise(r => setTimeout(r, 600));
      view.navFileContainerEl.scrollTop = 160;
      await new Promise(r => setTimeout(r, 400));
      return true;
    }, MIDDLE, OPEN);
    const before = await treeState(bob, MIDDLE);
    ctx.check('the middle pane\'s tree is open, scrolled and shows the logs before the switch', before.open.length >= OPEN.length && before.scroll > 0 && before.record, before);
    await clickReview(bob, MIDDLE);
    const shown = await reviewList(bob, MIDDLE);
    const full = await reviewList(bob, MIDDLE, true);
    ctx.check('on, the tree is hidden and the pane shows the list of waiting pages', full.open && full.treeHidden === true, { open: full.open, treeHidden: full.treeHidden });
    ctx.check('the list draws 30 rows first and the rest once its end comes into view', shown.drawn === 30 && full.paths.length === first.middle.count, { first: shown.drawn, all: full.paths.length, count: first.middle.count });
    ctx.check('the list holds exactly the waiting pages: no other file, no folder', JSON.stringify([...full.paths].sort()) === JSON.stringify([...first.middle.paths].sort()) && full.folders === 0,
      { extra: full.paths.filter(path => !first.middle.paths.includes(path)), missing: first.middle.paths.filter(path => !full.paths.includes(path)), folders: full.folders });
    ctx.check('it lists them in the tree\'s order', JSON.stringify(full.paths) === JSON.stringify(first.middle.paths), full.paths.slice(0, 6));
    ctx.check('a page bob must revise carries 需修改, a first round no chip', full.chips[REVIEW.revise] === '需修改' && full.chips[REVIEW.round] === '', { revise: full.chips[REVIEW.revise], round: full.chips[REVIEW.round] });
    ctx.check('the button shows the count as a badge and is pressed', full.badge === String(first.middle.count) && full.pressed === 'true', { badge: full.badge, pressed: full.pressed });
    ctx.check('Logs and Agent docs are disabled while the list shows', JSON.stringify(full.modes) === JSON.stringify([['review', 'false'], ['record', 'true'], ['audit', 'true']]), full.modes);
    await ctx.shot(bob, 'review-list');
    await bob.eval(() => { document.body.classList.replace('theme-light', 'theme-dark'); return true; });
    await sleep(300);
    await ctx.shot(bob, 'review-list-dark');
    await bob.eval(() => { document.body.classList.replace('theme-dark', 'theme-light'); return true; });
    for (const width of [1000, 600]) {
      await bob.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false }).catch(() => {});
      await sleep(400);
      await ctx.shot(bob, `review-list-${width}`);
    }
    await bob.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});

    // The keyboard moves through the list and opens a page; the hidden tree's own keys do nothing. bob1 shows Identity's
    // getting started guide, a modal whose scope takes the window's keys, so the keys go where Obsidian's keymap sends
    // them when the pane has the focus: the workspace's scope, which hands them to the active view's.
    const press = key => bob.eval((type, key) => {
      const leaf = window.app.workspace.getLeavesOfType(type)[0];
      if (window.app.workspace.activeLeaf !== leaf) window.app.workspace.setActiveLeaf(leaf, { focus: true });
      const event = new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true });
      const result = window.app.workspace.scope.handleKey(event, { modifiers: '', key, vkey: key });
      return { handled: result === false, active: window.app.workspace.activeLeaf?.view?.getViewType?.() ?? null, modals: document.querySelectorAll('.modal-container').length };
    }, MIDDLE, key);
    const presses = [await press('ArrowDown'), await press('ArrowDown')];
    const keyed = await bob.eval(type => {
      const view = window.app.workspace.getLeavesOfType(type)[0].view, list = view.containerEl.querySelector('.split-explorer-review-list');
      return { chosen: list?.querySelector('.split-explorer-review-row.has-focus')?.dataset.path ?? null, second: list?.querySelectorAll('.split-explorer-review-row')[1]?.dataset.path ?? null,
        tree: view.tree?.focusedItem?.file?.path ?? null };
    }, MIDDLE);
    ctx.check('↓ moves through the list, not through the hidden tree', Boolean(keyed.chosen) && keyed.chosen === keyed.second && keyed.tree === before.focused && presses.every(p => p.handled),
      { ...keyed, treeBefore: before.focused, presses });
    const enter = await press('Enter');
    // A person sees the page before choosing the next row. Obsidian reports the page as soon as its file is set, about 20 ms
    // before its tab has finished opening it, and ignores another open into that tab meanwhile, from a row of Files as
    // much as from this list (WorkspaceLeaf.setViewState while `working`); so the check waits until the tab is done.
    const entered = keyed.chosen ? await until(() => bob.eval(path => {
      const ws = window.app.workspace;
      return ws.getActiveFile()?.path === path && !ws.activeLeaf?.working ? path : null;
    }, keyed.chosen), 10, 300) : null;
    ctx.check('Enter opens the chosen page', Boolean(entered) && entered === keyed.chosen && enter.handled, { entered, enter });
    // A click opens a page in the same tab; it is marked in the list, and the hidden tree reveals nothing. The check waits
    // for the page (up to 3 s) and records how long it took.
    const rowClick = await bob.eval((type, path) => {
      const list = window.app.workspace.getLeavesOfType(type)[0].view.containerEl.querySelector('.split-explorer-review-list');
      const row = list.querySelector(`.split-explorer-review-row[data-path="${CSS.escape(path)}"]`);
      row?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return { row: Boolean(row), at: Date.now() };
    }, MIDDLE, WAITING[0]);
    const picked = await until(() => bob.eval(path => window.app.workspace.getActiveFile()?.path === path ? path : null, WAITING[0]), 10, 300);
    const pickedInfo = { picked: picked ?? await bob.eval(() => window.app.workspace.getActiveFile()?.path ?? null), row: rowClick.row, ms: await bob.eval(at => Date.now() - at, rowClick.at) };
    ctx.check('a click on a row opens its page', picked === WAITING[0], pickedInfo);
    const marked = await until(async () => { const active = (await reviewList(bob, MIDDLE)).active; return JSON.stringify(active) === JSON.stringify([WAITING[0]]) ? active : null; }, 10, 200);
    ctx.check('the open page is marked in the list', Boolean(marked), marked ?? (await reviewList(bob, MIDDLE)).active);

    // Without a vault walk per event: an edit of a waiting page's text asks Identity nothing; a change of its review does.
    const quiet = await bob.eval(async path => {
      const plugin = window.app.plugins.plugins['orbit-split-explorer'], file = window.app.vault.getAbstractFileByPath(path);
      let asked = 0;
      const mark = plugin.markReview;
      plugin.markReview = function (...args) { asked += 1; return mark.apply(this, args); };
      try {
        await window.app.vault.process(file, text => `${text}\n正文中追加的一句话。\n`);
        await new Promise(r => setTimeout(r, 1500));
        const text = asked;
        await window.app.fileManager.processFrontMatter(file, fm => { fm.orbit_review = 'pending'; });
        await new Promise(r => setTimeout(r, 1500));
        return { text, review: asked - text };
      } finally { delete plugin.markReview; }
    }, BULK[5]);
    ctx.check('an edit of a waiting page\'s text asks Identity nothing; a change of its review fields does', quiet.text === 0 && quiet.review >= 1, quiet);

    // The badges and the open list follow review steps, reviewers, moves, renames and deletions on bob1 within a second or
    // two: each step waits until what both panes show is current and shows the change.
    const follow = async (label, change, test) => {
      const result = await change();
      if (result?.ok === false) { ctx.check(`${label}: the change was made`, false, result); return null; }
      const { state, ms } = await settles(bob, s => current(s) && test(s));
      ctx.check(`${label}, within 2 s`, ms !== null && ms <= 2000, { ms, upper: state?.upper.badge, middle: state?.middle.badge, rows: state?.middle.rows?.length ?? null });
      return state;
    };
    const frontmatter = (path, change) => bob.eval(async (path, change) => {
      const file = window.app.vault.getAbstractFileByPath(path);
      await window.app.fileManager.processFrontMatter(file, fm => { Object.assign(fm, change); });
      return { ok: true };
    }, path, change);
    const move = (from, to) => bob.eval(async (from, to) => {
      const dir = to.split('/').slice(0, -1).join('/');
      if (dir && !window.app.vault.getAbstractFileByPath(dir)) await window.app.vault.createFolder(dir);
      await window.app.fileManager.renameFile(window.app.vault.getAbstractFileByPath(from), to);
      return { ok: true };
    }, from, to);
    await follow('bob requests changes: the page waits for its author maint and leaves bob\'s badge and list', () => reviewStep(bob, REVIEW.round, 'changes-requested', 'pending'), s => !sees(s, 'middle', REVIEW.round));
    await follow('bob approves a page: it waits for nobody', () => reviewStep(bob, BULK[0], 'approved', 'pending'), s => !sees(s, 'middle', BULK[0]));
    await follow('reviewers are added: alice to a page bob reviews (no change for bob), bob to maint\'s page (it waits for bob now)', async () => {
      await frontmatter(REVIEW.plain, { orbit_reviewers: ['bob', 'maint', 'alice'] });
      return frontmatter(REVIEW.other, { orbit_reviewers: ['maint', 'bob'] });
    }, s => sees(s, 'upper', REVIEW.other) && sees(s, 'upper', REVIEW.plain));
    await follow('bob is removed as a reviewer: the page leaves bob\'s badge', () => frontmatter(REVIEW.plain, { orbit_reviewers: ['maint', 'alice'] }), s => !sees(s, 'upper', REVIEW.plain));
    await follow('a waiting page moves from the middle to the upper pane', () => move(BULK[1], `公司/审阅测试/${BULK[1].split('/').pop()}`),
      s => !sees(s, 'middle', BULK[1]) && sees(s, 'upper', `公司/审阅测试/${BULK[1].split('/').pop()}`));
    const renamed = BULK[2].replace(/\.md$/, '（改名）.md');
    await follow('a waiting page is renamed: the open list names it anew', () => move(BULK[2], renamed), s => !sees(s, 'middle', BULK[2]) && sees(s, 'middle', renamed));
    await follow('a waiting page moves into the archive: it waits no more', () => move(BULK[3], `Archive/${BULK[3]}`), s => !sees(s, 'middle', BULK[3]) && !sees(s, 'middle', `Archive/${BULK[3]}`));
    await follow('a waiting page is deleted', () => bob.eval(async path => { await window.app.vault.delete(window.app.vault.getAbstractFileByPath(path)); return { ok: true }; }, BULK[4]),
      s => !sees(s, 'middle', BULK[4]));
    const NEW = '市场与增长/审阅测试/新的审阅请求.md';
    await follow('a review is requested on a new page', () => bob.eval(async (path, text) => { await window.app.vault.create(path, text); return { ok: true }; }, NEW, reviewPage({ reviewers: ['bob'] })),
      s => sees(s, 'middle', NEW));

    // A second round, by sync from another device: maint, the author, revises the page bob sent back; on bob1 it waits
    // again, in round 2. Meanwhile it waits for maint, and maint's middle pane says when nothing waits there any more.
    await syncNow(bob); await syncNow(maint);
    const maintRound = await settles(maint, s => sees(s, 'middle', REVIEW.round), Date.now(), 30000);
    ctx.check('after the sync the page bob sent back waits for maint, its author, with 需修改', maintRound.ms !== null && maintRound.state.middle.pages.some(([path, state]) => path === REVIEW.round && state === 'changes-requested'),
      maintRound.state?.middle.pages);
    const revised = await reviewStep(maint, REVIEW.round, 'revised', 'changes-requested');
    ctx.check('maint reports the revision', revised.ok, revised);
    const maintEmpty = await settles(maint, s => s.middle.count === 0);
    ctx.check('maint\'s middle pane counts nothing any more', maintEmpty.ms !== null, maintEmpty.state?.middle.paths);
    await clickReview(maint, MIDDLE);
    const empty = await reviewList(maint, MIDDLE);
    ctx.check('with nothing waiting the list says so', empty.open && Boolean(empty.empty?.includes('没有等你审阅的页面')) && empty.paths.length === 0 && empty.badge === '', empty);
    await ctx.shot(maint, 'review-empty');
    await clickReview(maint, MIDDLE);
    await syncNow(maint); await syncNow(bob);
    const pulled = Date.now();
    const second = await settles(bob, s => current(s) && sees(s, 'middle', REVIEW.round) && s.middle.pages.some(([path, state, round]) => path === REVIEW.round && state === 'revised' && round === 2), pulled, 30000);
    ctx.check('on bob1 the revised page is back in the badge and the list, in round 2, a second or two after the sync pulled it', second.ms !== null && second.ms <= 3000, { ms: second.ms, badge: second.state?.middle.badge });
    ctx.check('its row carries 第 2 轮', (await reviewList(bob, MIDDLE, true)).chips[REVIEW.round] === '第 2 轮');

    // The counts still equal the Board's after all of that.
    const last = await reviewState(bob), boardLast = await boardReviews(bob), all = [...last.upper.paths, ...last.middle.paths];
    ctx.check('the counts still add up to the Board\'s Reviews tab count', boardLast.count === last.upper.count + last.middle.count && boardLast.outside.length === 0,
      { board: boardLast.count, upper: last.upper.count, middle: last.middle.count });
    ctx.check('and the lists still hold exactly the Board\'s pages', JSON.stringify(boardLast.paths) === JSON.stringify([...all].sort()),
      { onlyBoard: boardLast.paths.filter(path => !all.includes(path)), onlySplitView: all.filter(path => !boardLast.paths.includes(path)) });

    // Off, the tree comes back exactly as it was: scroll position, open folders, the first row in view, the logs.
    await clickReview(bob, MIDDLE);
    const after = await treeState(bob, MIDDLE), closed = await reviewList(bob, MIDDLE);
    ctx.check('off, the list is gone and the tree shows again', !closed.open && after.shown && closed.pressed === 'false', { open: closed.open, shown: after.shown });
    ctx.check('the tree keeps its scroll position and first row', after.scroll === before.scroll && after.anchor === before.anchor, { before: [before.scroll, before.anchor], after: [after.scroll, after.anchor] });
    ctx.check('the tree keeps its open folders', JSON.stringify(after.open) === JSON.stringify(before.open), { before: before.open, after: after.open });
    ctx.check('Logs is on again and Agent docs as it was', after.record === before.record && after.audit === before.audit && JSON.stringify(closed.modes) === JSON.stringify([['review', 'false'], ['record', 'false'], ['audit', 'false']]), closed.modes);
    await bob.eval(type => { const plugin = window.app.plugins.plugins['orbit-split-explorer'], view = window.app.workspace.getLeavesOfType(type)[0].view; plugin.setMode(view, 'record', false); return true; }, MIDDLE);

    // The command opens the list of the pane used last.
    const command = await bob.eval(async (type, id) => {
      window.app.workspace.setActiveLeaf(window.app.workspace.getLeavesOfType(type)[0], { focus: true });
      await new Promise(r => setTimeout(r, 300));
      const ran = window.app.commands.executeCommandById(id);
      await new Promise(r => setTimeout(r, 500));
      const list = window.app.workspace.getLeavesOfType(type)[0].view.containerEl.querySelector('.split-explorer-review-list');
      const paths = [...(list?.querySelectorAll('.split-explorer-review-row') ?? [])].map(row => row.dataset.path);
      window.app.commands.executeCommandById(id);
      return { ran, paths };
    }, UPPER, 'orbit-split-explorer:show-review');
    ctx.check('the command 显示待我审阅的页面 lists the upper pane\'s waiting pages', command.ran === true && JSON.stringify([...command.paths].sort()) === JSON.stringify([...last.upper.paths].sort()), command);

    // Without Orbit Identity the switch is hidden; it comes back with Identity.
    const alone = await bob.eval(async types => {
      const plugins = window.app.plugins, out = {};
      await plugins.disablePlugin('orbit-identity');
      await new Promise(r => setTimeout(r, 1500));
      out.hidden = types.map(type => window.app.workspace.getLeavesOfType(type)[0]?.view?.containerEl.querySelector('.split-explorer-review-button')?.classList.contains('split-explorer-hidden') ?? null);
      await plugins.enablePlugin('orbit-identity');
      return out;
    }, [UPPER, MIDDLE]);
    ctx.check('without Orbit Identity the switch is hidden in both panes', JSON.stringify(alone.hidden) === JSON.stringify([true, true]), alone);
    const back = await settles(bob, s => s.middle.count === last.middle.count && s.upper.count === last.upper.count, Date.now(), 60000);
    const shownAgain = await reviewList(bob, MIDDLE);
    ctx.check('with Identity back the switch shows the same counts again', back.ms !== null && shownAgain.hidden === false, { ms: back.ms, upper: back.state?.upper.count, middle: back.state?.middle.count });

    // 8. A new request for review (`review.request`, api.reviews.request) puts an approved agent page back to 待审阅 in a
    //    new round; the reviewers and everyone who may edit the page may ask. maint reviews and approves two pages; bob,
    //    who reviews neither, asks again for the one he may edit (the team's) and for the one he may not (maint's, open to
    //    its participants). Every result is read back from the files, on both devices.
    const AGAIN = { open: '知识与指南/审阅测试/再次审阅.md', closed: '知识与指南/审阅测试/不可编辑的页面.md' };
    const reviewsApi = (host, call, path) => host.eval(async (call, path) => {
      const api = window.app.plugins.plugins['orbit-identity']?.api;
      try { return { ok: true, value: call === 'bridge' ? await api.request({ operation: 'review.request', path }) : await api.reviews[call](path) }; }
      catch (error) { return { ok: false, error: String(error?.message || error) }; }
    }, call, path);
    ctx.require(await bob.eval(() => typeof window.app.plugins.plugins['orbit-identity']?.api?.reviews?.request === 'function'), 'Orbit Identity has no api.reviews.request');
    const todoFor = async (host, path) => { await notifyRefresh(host); return ((await notifyList(host))?.todo || []).find(row => row.targetId === path && String(row.category || '').startsWith('page')) || null; };
    await maint.eval(async files => { for (const [path, text] of Object.entries(files)) { if (!window.app.vault.getAbstractFileByPath('知识与指南/审阅测试')) await window.app.vault.createFolder('知识与指南/审阅测试').catch(() => {}); await window.app.vault.create(path, text); } return true; },
      { [AGAIN.open]: reviewPage({ reviewers: ['maint'] }), [AGAIN.closed]: reviewPage({ reviewers: ['maint'], more: ['orbit_owner: maint', 'orbit_permission: participants', 'orbit_editors: [maint]'] }) });
    const firstTodo = await until(() => todoFor(maint, AGAIN.open), 20, 1000);
    for (const path of Object.values(AGAIN)) {
      const approved = await until(async () => { const step = await reviewStep(maint, path, 'approved', 'pending'); return step.ok ? step : null; }, 10, 1000);
      if (!approved) ctx.check(`maint approves ${path}`, false, await reviewStep(maint, path, 'approved', 'pending'));
    }
    await syncNow(maint); await syncNow(bob);
    // bob1 has both pages approved, and the journal record of each page's review decision.
    const approvedOnBob = await until(() => bob.eval(paths => {
      const api = window.app.plugins.plugins['orbit-identity']?.api, rows = paths.map(path => { try { return api.reviews.get(path); } catch { return null; } });
      return rows.every(row => row?.state === 'approved' && row.decisionId && api.get('decision', row.decisionId)) ? rows.map(row => ({ path: row.path, round: row.round, decision: row.decisionId })) : null;
    }, Object.values(AGAIN)), 20, 1000);
    ctx.require(approvedOnBob, `bob1 did not receive both approved pages with their review decisions (${JSON.stringify(await bob.eval(paths => paths.map(path => { try { return window.app.plugins.plugins['orbit-identity'].api.reviews.get(path); } catch (error) { return String(error.message); } }), Object.values(AGAIN)))})`);
    const roundBefore = approvedOnBob[0].round, bobDevice = ctx.device('bob1'), maintDevice = ctx.device('maint');
    const asked = await reviewsApi(bob, 'request', AGAIN.open);
    const reopened = await readDisk(bobDevice, AGAIN.open) || '';
    const banner = reopened.split('\n').find(line => line.startsWith('> [!danger] Agent 撰写')) || '';
    ctx.check('bob, who may edit the page but is not its reviewer, asks again: it reads pending, one round later, 待 maint 审阅',
      asked.ok && /^orbit_review: pending$/m.test(reopened) && new RegExp(`^orbit_review_round: ${roundBefore + 1}$`, 'm').test(reopened) && /^status: review$/m.test(reopened) && banner === '> [!danger] Agent 撰写 · 待 maint 审阅',
      { asked: asked.ok ? asked.value?.state : asked.error, roundBefore, banner, frontMatter: reopened.split('\n---')[0] });
    await syncNow(bob); await syncNow(maint);
    const onMaint = await until(async () => { const text = await readDisk(maintDevice, AGAIN.open); return text === reopened ? text : null; }, 10, 1000);
    ctx.check('the front matter and the banner arrive on maint through Orbit Sync', Boolean(onMaint), { same: Boolean(onMaint) });
    // The reviewer's 待审阅 count, the review row's `waiting` and Notify's review to-do: a new round is a new to-do.
    const recounted = await settles(maint, s => sees(s, 'upper', AGAIN.open), Date.now(), 20000);
    const row = await maint.eval(path => { const found = window.app.plugins.plugins['orbit-identity'].api.reviews.list().find(item => item.path === path); return found ? { state: found.state, round: found.round, waiting: found.waiting } : null; }, AGAIN.open);
    ctx.check('maint\'s 待审阅 counts the page again and its review row waits for maint', recounted.ms !== null && row?.waiting === true && row.state === 'pending', { ms: recounted.ms, upper: recounted.state?.upper.count, row });
    const nextTodo = await until(async () => { const todo = await todoFor(maint, AGAIN.open); return todo && todo.id !== firstTodo?.id ? todo : null; }, 20, 1000);
    ctx.check('Notify on maint shows the page\'s review to-do again, as a new to-do of the new round', Boolean(firstTodo) && Boolean(nextTodo) && !nextTodo.archived,
      { first: firstTodo && { id: firstTodo.id.slice(0, 12), category: firstTodo.category }, next: nextTodo && { id: nextTodo.id.slice(0, 12), category: nextTodo.category, archived: nextTodo.archived } });
    // On a page that is already pending, a request (through the API and through the bridge) changes no byte.
    const pending = await readDisk(bobDevice, AGAIN.open);
    const again = [await reviewsApi(bob, 'request', AGAIN.open), await reviewsApi(bob, 'bridge', AGAIN.open)];
    await sleep(1500);
    ctx.check('asking again while the page is pending changes nothing in the file', again.every(result => result.ok) && (await readDisk(bobDevice, AGAIN.open)) === pending, again.map(result => result.ok ? result.value?.state : result.error));
    // bob may not edit maint's page: refused with the reviewers' message, and the file stays as it is.
    const closedBefore = await readDisk(bobDevice, AGAIN.closed);
    const refused = await reviewsApi(bob, 'request', AGAIN.closed);
    await sleep(1000);
    ctx.check('a member who may not edit the page is refused with the reviewers-only message, and the file is unchanged',
      !refused.ok && /审阅人|reviewers/.test(refused.error) && (await readDisk(bobDevice, AGAIN.closed)) === closedBefore, refused.ok ? refused.value : refused.error);
  },
};
