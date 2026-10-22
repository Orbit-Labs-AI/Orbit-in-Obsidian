// Release notification (brief §1.2, §2.3): the maintainer commits a release record → the member's Notify shows one
// Activity row "maint 发布了 Orbit 协作套件 0.0.3", at most one banner, and the To-do "更新到 Orbit 协作套件 0.0.3" with
// 查看更新说明 / 复制更新提示词 / 重启 Obsidian; copying yields the guide's ```text block (captured, never the system
// clipboard). A record committed by a non-maintainer produces nothing.
import { syncNow, writeNote, notifyList, notifyRefresh, banners, openInbox, sleep } from '../lib.mjs';

const VERSION = '0.0.3', NOTES = '项目/Orbit 协作套件/修复记录 0.0.3.md', GUIDE = '指南/更新 Orbit 协作套件 0.0.3.md';
const PROMPT = '请按 TeamHub 指南更新 Orbit 协作套件到 0.0.3：先暂停同步，再拉取，最后重启 Obsidian。';
const bump = v => v.replace(/(\d+)$/, n => String(Number(n) + 1));
const releaseRows = (list, version) => ({
  activity: (list?.activity || []).filter(r => /release/i.test(r.kind || '') && JSON.stringify(r).includes(version)),
  todo: (list?.todo || []).filter(r => /release|update/i.test(`${r.kind} ${r.category || ''}`) && JSON.stringify(r).includes(version)),
});

export default {
  name: 'release', title: 'A release record → member\'s Notify shows the row and the to-do', devices: ['maint', 'bob1'], timeout: 240000,
  async run(ctx) {
    const maint = ctx.hosts.maint, bob = ctx.hosts.bob1;
    // Versions one patch above this build, so the to-do stays open (this device does not run them yet).
    const plugins = Object.fromEntries(Object.entries(ctx.env.versions).map(([id, v]) => [id, bump(v)]));
    const record = { schema: 1, tool: 'orbit-collab', version: VERSION, build: `${VERSION}+2026.10.23`, plugins, at: new Date().toISOString(), by: 'maint',
      title: `Orbit 协作套件 ${VERSION}`, summary: '修复多设备同步与通知，拆分资源管理器加入套件。', notes: NOTES, guide: GUIDE,
      // Optional field: 复制更新提示词 copies it; the guide's ```text block holds the same text.
      prompt: PROMPT };
    await writeNote(maint, NOTES, `# 修复记录 ${VERSION}\n\n## 中文\n\n- 修复归档待办复现。\n\n## English\n\n- Archived to-dos no longer come back.\n`);
    await writeNote(maint, GUIDE, `# 更新 Orbit 协作套件 ${VERSION}\n\n复制下面的提示词交给你的智能体：\n\n\`\`\`text\n${PROMPT}\n\`\`\`\n`);
    await writeNote(maint, `Agent/collaboration/releases/orbit-collab-v${VERSION}.json`, JSON.stringify(record, null, 2) + '\n');
    await syncNow(maint); await syncNow(bob);
    let rows = { activity: [], todo: [] }, list = null;
    for (let i = 0; i < 30; i++) { await notifyRefresh(bob); list = await notifyList(bob); rows = releaseRows(list, VERSION); if (rows.activity.length && rows.todo.length) break; await sleep(2000); }
    ctx.check('bob1 has one release Activity row', rows.activity.length === 1, { rows: rows.activity.map(r => ({ id: r.id, kind: r.kind })), feed: list?.feed, kinds: (list?.activity || []).map(r => r.kind) });
    ctx.check('bob1 has one update To-do', rows.todo.length === 1, rows.todo.map(r => ({ id: r.id, kind: r.kind, read: r.read })));
    const sent = (await banners(bob)).filter(b => `${b.title} ${b.body}`.includes(VERSION));
    ctx.check('at most one banner for the release', sent.length <= 1, sent);
    const activityText = await openInbox(bob) || '';
    await ctx.shot(bob, 'activity-release');
    ctx.check('the Activity tab says "maint 发布了 Orbit 协作套件 0.0.3"', /maint\s*发布了\s*Orbit 协作套件 0\.0\.3/.test(activityText), activityText.slice(0, 300));
    // The to-do lives in the To-do tab: two buttons on the card; 重启 Obsidian is an overflow action (api.actions; menus do not render in background hosts).
    const card = await bob.eval(async version => {
      const root = document.querySelector('.workspace-leaf-content[data-type="orbit-notify-inbox"]'); if (!root) return { error: 'no inbox' };
      const wait = ms => new Promise(r => setTimeout(r, ms));
      root.querySelector('button[data-tab="todo"]')?.click(); await wait(800);
      const title = `更新到 Orbit 协作套件 ${version}`;
      const candidates = [...root.querySelectorAll('*')].filter(el => el.innerText?.includes(title) && el.querySelector('.orbit-notify-overflow'));
      const box = candidates.sort((x, y) => x.innerText.length - y.innerText.length)[0];
      if (!box) return { tab: root.innerText.slice(0, 600), error: 'no to-do card' };
      const buttons = [...box.querySelectorAll('button')].map(el => el.innerText.trim()).filter(Boolean);
      let electronStub = false; try { electronStub = String(require('electron').clipboard.writeText).includes('keep'); } catch {}
      const stubs = { navigator: String(navigator.clipboard?.writeText).includes('keep'), electron: electronStub };
      [...box.querySelectorAll('button')].find(el => /复制更新提示词/.test(el.innerText))?.click();
      for (let i = 0; i < 15 && !window.__e2eClipboard.length; i++) await wait(200);
      return { title: box.innerText.includes(title), buttons, stubs, clipboard: window.__e2eClipboard.slice(-1)[0] || null, tab: root.innerText.slice(0, 600) };
    }, VERSION);
    ctx.check('the To-do tab shows "更新到 Orbit 协作套件 0.0.3"', card.title === true, card.error || card.tab?.slice(0, 300));
    ctx.check('the card\'s buttons are 查看更新说明 and 复制更新提示词', ['查看更新说明', '复制更新提示词'].every(x => card.buttons?.includes(x)), card.buttons);
    const actions = await bob.eval(id => { try { return window.app.plugins.plugins['orbit-notify'].api.actions(id); } catch (error) { return { error: String(error?.message || error) }; } }, rows.todo[0]?.id);
    ctx.check('the to-do offers restart (重启 Obsidian) among its actions', Array.isArray(actions) && actions.some(a => a.action === 'restart'), actions);
    // Passes when a stub captured exactly the block; fails if neither stub was active (the real clipboard could have been written).
    ctx.check('复制更新提示词 copies exactly the record\'s prompt (= the guide\'s text block; captured, not the system clipboard)', (card.stubs?.navigator || card.stubs?.electron) && card.clipboard?.trim() === PROMPT, { stubs: card.stubs, clipboard: card.clipboard });
    await ctx.shot(bob, 'todo-release');
    await bob.eval(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    // A record that a non-maintainer commits (even with "by": "maint") is ignored.
    const forged = { ...record, version: '0.0.4', build: '0.0.4+2026.10.23', title: 'Orbit 协作套件 0.0.4' };
    await writeNote(bob, 'Agent/collaboration/releases/orbit-collab-v0.0.4.json', JSON.stringify(forged, null, 2) + '\n');
    await syncNow(bob); await syncNow(maint); await sleep(3000); await notifyRefresh(maint);
    const fake = releaseRows(await notifyList(maint), '0.0.4');
    ctx.check('a record committed by bob produces no row or to-do on maint', !fake.activity.length && !fake.todo.length, fake);
  },
};
