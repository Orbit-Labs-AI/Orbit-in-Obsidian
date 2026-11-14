// The team's records, made through the plugins' own APIs on the device of the member who makes them, so every record
// is real: display names on the member cards, folder owners, tasks with priorities, due dates and subtasks, a comment
// thread with replies, a vote, page reviews, a project bound to the local GitHub stand-in (mock-github.mjs, 127.0.0.1
// only, with an invented repository and a test token that exists only there), whiteboard positions, and last the
// changes that the member's team activity and notifications show: a mention and two edits by the maintainer after the
// member's last visit. Runs once after the devices started; returns what the shots refer to.
import { syncNow, sleep, commitOld, readDisk } from '../lib.mjs';
import { startMockGitHub } from '../mock-github.mjs';
import { TEAM, day, syncTitle } from './vault.mjs';

const TOKEN = 'guide-test-token-0123456789abcdef'; // Known only to the local stand-in.
const PAGES = {
  requirements: `${TEAM.project}/需求说明 - 日程共享.md`, checklist: `${TEAM.project}/发布检查清单 1.4.md`,
  sprint: cal => `${TEAM.project}/迭代记录/${cal.sprint} Sprint 21 回顾.md`, research: cal => `${TEAM.project}/Agent 调研/${cal.research} 日程共享竞品调研.md`,
  meeting: cal => `公司/会议记录/${cal.meeting} 周会.md`, plan: '市场与增长/1.4 发布推广计划.md', issues: `${TEAM.project}/1.4 已知问题.md`,
};
// The passage of the requirements note that the comment thread is about.
const THREAD = { passage: '链接默认 7 天有效，创建者可以改成 1 天或永久。', texts: ['7 天会不会太短？家里人共享日程一般是长期的。', '长期共享走“成员”邀请，不靠链接；链接只解决第一次打开。', '明白，那我在邀请弹窗里加一句说明。'] };

// Identity's request API on a device; throws with the operation's name.
async function request(host, body, plugin = 'orbit-identity') {
  const result = await host.eval(async (body, plugin) => {
    try { return { ok: true, value: await window.app.plugins.plugins[plugin].api.request(body) }; }
    catch (error) { return { ok: false, error: String(error?.message || error) }; }
  }, body, plugin);
  if (!result.ok) throw new Error(`${body.operation} on ${host.name}: ${result.error}`);
  return result.value;
}
async function syncAll(hosts, rounds = 1) {
  for (let i = 0; i < rounds; i++) for (const host of Object.values(hosts)) await syncNow(host);
}
async function until(test, { tries = 40, wait = 500, label = 'condition' } = {}) {
  let last;
  for (let i = 0; i < tries; i++) { try { last = await test(); } catch (error) { last = String(error?.message || error); } if (last && typeof last !== 'string') return last; await sleep(wait); }
  throw new Error(`timed out waiting for ${label} (last: ${JSON.stringify(last)?.slice(0, 200)})`);
}

// The member's display name (alias) on their own member card.
async function setAlias(host, label) {
  return host.eval(async label => {
    const plugin = window.app.plugins.plugins['orbit-identity'], actor = plugin.getActor();
    for (let i = 0; i < 80 && !plugin.journal.get('member', actor); i++) await new Promise(resolve => setTimeout(resolve, 500));
    const member = plugin.journal.get('member', actor);
    if (member?.values.label === label) return 'kept';
    await plugin.mutate('member', actor, { label }, { expectedHeads: member?.heads || [] });
    return 'set';
  }, label);
}

// The invented repository on the stand-in: pull requests and issues in Chinese, one asking for bob's review.
function githubState(repo) {
  const user = login => ({ login, avatar_url: '', html_url: `https://github.com/${login}` });
  const at = (days, hours = 0) => new Date(Date.now() - days * 86400000 - hours * 3600000).toISOString();
  const html = (kind, n) => `https://github.com/${repo}/${kind}/${n}`;
  const pull = (n, title, author, extra) => ({ number: n, title, state: 'open', draft: false, user: user(author), assignees: [], labels: [], comments: 0, html_url: html('pull', n),
    pull_request: { url: '', html_url: html('pull', n) }, requested_reviewers: [], head: { ref: `feature/${n}`, sha: String(n % 10).repeat(40) }, base: { ref: 'main' }, merged: false, ...extra });
  return {
    repo, defaultBranch: 'main', private: false, viewer: 'bob',
    items: [
      pull(15, '日程共享：邀请弹窗和有效期选项', 'maint', { created_at: at(1, 5), updated_at: at(0, 2), body: '对应需求说明里的“邀请链接的规则”。\n\n- 弹窗先展示链接，再给出有效期\n- 默认 7 天', requested_reviewers: [user('bob')],
        labels: [{ name: '1.4', color: '1d76db' }], additions: 214, deletions: 37, changed_files: 9, mergeable_state: 'clean', head: { ref: 'feature/share-invite', sha: '5'.repeat(40) } }),
      pull(16, '1.4 更新说明（中英文）', 'maint', { draft: true, created_at: at(0, 6), updated_at: at(0, 4), body: '先放中文，英文明天补。', additions: 18, deletions: 2, changed_files: 2, head: { ref: 'docs/release-notes', sha: '6'.repeat(40) } }),
      pull(14, '小组件改用系统调度刷新', 'bob', { state: 'closed', merged: true, created_at: at(6), updated_at: at(4), closed_at: at(4), merged_at: at(4), body: '平均延迟从 5 分钟降到 40 秒。',
        pull_request: { url: '', html_url: html('pull', 14), merged_at: at(4) }, additions: 96, deletions: 51, changed_files: 4, head: { ref: 'fix/widget-refresh', sha: '4'.repeat(40) } }),
      { number: 12, title: '邀请链接过期后仍能打开日程详情', state: 'open', user: user('maint'), assignees: [user('bob')], labels: [{ name: 'bug', color: 'd73a4a' }], comments: 1, created_at: at(2), updated_at: at(1), body: '从通知点进来时没有检查链接是否过期。', html_url: html('issues', 12) },
      { number: 9, title: '推送文案中英文对齐', state: 'open', user: user('maint'), assignees: [user('maint')], labels: [{ name: '文案', color: 'fbca04' }], comments: 0, created_at: at(5), updated_at: at(3), body: '中英文各差两条。', html_url: html('issues', 9) },
      { number: 7, title: '深色模式下日期选择器对比度不足', state: 'closed', state_reason: 'completed', user: user('bob'), assignees: [user('bob')], labels: [{ name: 'bug', color: 'd73a4a' }], comments: 0, created_at: at(9), updated_at: at(7), closed_at: at(7), body: '', html_url: html('issues', 7) },
    ],
    comments: { 12: [{ id: 120, user: user('maint'), created_at: at(1), updated_at: at(1), body: '我这边能稳定复现，先记在 1.4 已知问题里。', html_url: `${html('issues', 12)}#issuecomment-120` }] },
    reviews: { 15: [], 16: [] },
    files: { 15: [{ filename: 'App/Share/InviteSheet.swift', status: 'added', additions: 142, deletions: 0, changes: 142, patch: '@@ -0,0 +1,3 @@\n+import SwiftUI\n+\n+struct InviteSheet: View {' }] },
    checks: { ['5'.repeat(40)]: { state: 'success', runs: [{ name: '构建与测试', status: 'completed', conclusion: 'success', html_url: '' }] } },
    contents: {}, refs: { main: 'c'.repeat(40) },
  };
}

// Tasks: [key, values without ids, parent key]. Due dates are days from today; assignees are logins.
function taskPlan(cal) {
  const due = offset => day(cal.now, offset), project = '轻舟日程';
  return [
    ['release', { title: '1.4 版本提交审核', assignees: ['maint'], priority: 'high', status: 'in-progress', due: cal.release, labels: ['1.4'], project }],
    ['screens', { title: '更新应用商店截图（新配色）', assignees: ['bob'], priority: 'medium', status: 'todo', due: due(cal.friday - 1), labels: ['1.4', '设计'], project }, 'release'],
    ['notes', { title: '写 1.4 更新说明（中英文）', assignees: ['maint'], priority: 'medium', status: 'in-progress', due: due(cal.friday - 1), labels: ['1.4'], project }, 'release'],
    ['regression', { title: '回归测试：日程共享与小组件', assignees: ['bob'], priority: 'high', status: 'todo', due: due(cal.friday - 1), labels: ['1.4'], project }, 'release'],
    ['design', { title: '日程共享交互稿第二版', assignees: ['bob'], priority: 'high', status: 'in-review', due: due(0), labels: ['设计'], project }],
    ['expired', { title: '链接过期页的插图', assignees: ['bob'], priority: 'low', status: 'backlog', due: due(7), labels: ['设计'], project }],
    ['push', { title: '推送文案中英文对齐', assignees: ['maint'], priority: 'medium', status: 'in-progress', due: due(1), labels: ['文案'], project }],
    ['darkmode', { title: '修复深色模式下日期选择器的对比度', assignees: ['bob'], priority: 'medium', status: 'done', due: due(-3), labels: ['设计'], project }],
    ['revoke', { title: '收回链接后本地副本的处理方案', assignees: ['maint'], priority: 'medium', status: 'todo', due: due(5), project }],
    ['article', { title: '公众号文章《和家人一起安排每一天》', assignees: ['maint'], priority: 'medium', status: 'todo', due: due(6), labels: ['推广'] }],
    ['partners', { title: '整理渠道合作的试点数据', assignees: ['maint'], priority: 'low', status: 'backlog', due: due(14) }],
    ['ipad', { title: '采购一台测试用 iPad', assignees: ['maint'], priority: 'low', status: 'todo', due: due(3) }],
    // Nobody's yet: the task a member takes in the guide.
    ['known', { title: '整理 1.4 的已知问题', assignees: [], priority: 'medium', status: 'todo', due: due(2), labels: ['1.4'], project }],
  ];
}

export async function seedTeam({ env, hosts, say, cal }) {
  const { maint, bob1: bob } = hosts, seed = { cal, team: TEAM, pages: Object.fromEntries(Object.entries(PAGES).map(([key, value]) => [key, typeof value === 'function' ? value(cal) : value])) };
  // 1. Display names, one member after the other (each rename rewrites both members' board pages). Only the member's
  //    own device renames their folder, and tasks for a member need the renamed folder, so each rename has to reach
  //    every device before the next step.
  const folders = Object.entries(TEAM.names).map(([login, name]) => `团队/${name} (@${login})`);
  for (const host of [maint, bob]) {
    say(`${host.name}: display name ${await setAlias(host, TEAM.names[host.device.login])}`);
    const own = `团队/${TEAM.names[host.device.login]} (@${host.device.login})`;
    await until(() => host.eval(path => { const plugin = window.app.plugins.plugins['orbit-identity']; return Boolean(window.app.vault.getAbstractFileByPath(path)) && !plugin.extension?.memberFolders?.renaming && !plugin.folderError || null; }, own),
      { tries: 60, label: `${own} on ${host.name}` });
    await syncAll(hosts, 2);
  }
  for (const host of [maint, bob]) {
    await until(async () => {
      const seen = await host.eval(paths => paths.every(path => window.app.vault.getAbstractFileByPath(path)) && window.app.plugins.plugins['orbit-identity'].getMembers().filter(member => member.label && member.label !== member.id).length >= 2, folders);
      if (!seen) await syncAll(hosts, 1);
      return seen || null;
    }, { tries: 20, wait: 1000, label: `both members' folders and names on ${host.name}` });
  }

  // 2. Folder owners: the marketing folder is the maintainer's alone; the project folder is open to every member.
  await request(maint, { operation: 'access.set', path: '市场与增长/', rule: { owners: ['maint'], editors: [], duty: '对外文案和推广计划，发布前由林知远确认' } });
  await request(maint, { operation: 'access.set', path: `${TEAM.project}/`, rule: { owners: ['maint'], editors: ['*'], duty: '轻舟日程的需求、设计和发布文档' } });

  // 3. Tasks, by the maintainer; subtasks under their parent.
  const ids = {};
  for (const [key, values, parent] of taskPlan(cal)) {
    const made = await request(maint, { operation: 'task.create', values: { ...values, ...(parent ? { parentId: ids[parent] } : {}) } });
    ids[key] = made.id;
  }
  seed.tasks = ids;
  say(`maint: ${Object.keys(ids).length} tasks`);

  // 4. A vote in the weekly meeting note, and the maintainer's own ballot.
  const vote = await request(maint, { operation: 'decision.create', values: { title: '1.4 什么时候提审？', options: ['周五照常提审', '等推送文案改完，下周二提审', '先提审，文案在 1.4.1 再改'],
    closesAt: cal.release, allowOther: false, context: '推送文案还差两条；审核一般要两到三天。' }, insert: { path: seed.pages.meeting, heading: '待决定' } }, 'orbit-decisions');
  seed.decision = vote.decision?.id || vote.decision;
  await maint.eval(async id => { await window.app.plugins.plugins['orbit-decisions'].api.vote(id, ['option-3']); return true; }, seed.decision);

  // 5. The two agent pages wait for bob's review: their review decisions.
  for (const page of [seed.pages.sprint, seed.pages.research]) await request(maint, { operation: 'review.request', path: page });
  await syncAll(hosts, 2);

  // 6. A comment thread on the requirements: bob asks, maint answers, bob replies.
  const thread = async (host, { root = '', text }) => host.eval(async (path, passage, root, text) => {
    const api = window.app.plugins.plugins['orbit-identity'].api, comments = api.comments;
    await comments.refresh({ scan: true });
    if (!root) {
      const doc = comments.document(path), file = window.app.vault.getAbstractFileByPath(path), raw = await window.app.vault.read(file);
      const from = raw.indexOf(passage);
      const anchor = await comments.capture({ path, expectedHash: doc.documentHash, from, to: from + passage.length });
      return (await comments.add({ topicKind: 'document', text, anchor, expectedSourceHash: doc.documentHash })).id;
    }
    const revision = comments.revision('document', root), parent = api.get('comment', root);
    return (await comments.add({ topicKind: 'document', topicId: root, text, expectedTopicHeads: revision.expectedTopicHeads, expectedParentHeads: parent.heads, expectedSourceHash: revision.expectedSourceHash })).id;
  }, seed.pages.requirements, THREAD.passage, root, text);
  const root = await thread(bob, { text: THREAD.texts[0] });
  await syncAll(hosts, 1);
  await until(() => maint.eval(id => Boolean(window.app.plugins.plugins['orbit-identity'].api.get('comment', id)) || null, root), { label: 'the thread on maint' });
  await thread(maint, { root, text: THREAD.texts[1] });
  await syncAll(hosts, 1);
  await until(() => bob.eval(id => window.app.plugins.plugins['orbit-identity'].api.list('comment').filter(c => c.values.documentId === id).length >= 2 || null, root), { label: 'the reply on bob1' });
  await thread(bob, { root, text: THREAD.texts[2] });
  seed.thread = root;

  // 7. The project: the maintainer points the team at the stand-in and binds the folder; bob connects with the test token.
  const mock = await startMockGitHub({ state: githubState(TEAM.repo), token: TOKEN });
  seed.github = mock; seed.close = () => mock.close();
  for (const host of [maint, bob]) await host.eval(async base => { await window.app.plugins.plugins['orbit-projects'].updateSettings({ apiBase: base }); return true; }, mock.url);
  await request(maint, { operation: 'projects.set', projects: { qingzhou: { name: '轻舟日程 iOS', folder: TEAM.project, repo: TEAM.repo } } }, 'orbit-projects');
  await syncAll(hosts, 2);
  await until(() => bob.eval(url => window.app.plugins.plugins['orbit-projects'].settings.apiBase === url && window.app.plugins.plugins['orbit-projects'].api.projects().length > 0 || null, mock.url), { label: 'the project binding on bob1' });
  const connected = await bob.eval(async token => { try { return (await window.app.plugins.plugins['orbit-projects'].connect({ source: 'token', token })).login; } catch (error) { return String(error?.message || error); } }, TOKEN);
  if (connected !== 'bob') throw new Error(`bob1 could not connect to the stand-in: ${connected}`);
  // One look at the project fills the device's GitHub cache, which the link card reads.
  await bob.eval(async () => { await window.app.plugins.plugins['orbit-projects'].api.open({ project: 'qingzhou' }); return true; });
  await until(() => bob.eval(url => Boolean(window.app.plugins.plugins['orbit-projects'].api.lookup(url)) || null, `https://github.com/${TEAM.repo}/pull/15`), { label: 'pull request 15 in the cache' });
  await bob.eval(() => { for (const leaf of window.app.workspace.getLeavesOfType('orbit-projects')) leaf.detach(); return true; });

  // 8. bob's whiteboard, every task placed (a task without a place lands on the others; cards are 240 × 96): the release,
  // the task without an owner right of it with nothing between them (the guide drags a relation from one to the
  // other), the release's subtasks above and below that task, and every other task in two columns further right.
  const grid = [['release', 40, 150], ['screens', 360, 0], ['known', 360, 150], ['notes', 360, 330], ['regression', 360, 480],
    ['revoke', 680, 0], ['design', 680, 150], ['expired', 680, 330], ['push', 680, 480],
    ['darkmode', 1000, 0], ['article', 1000, 150], ['partners', 1000, 330], ['ipad', 1000, 480]];
  await request(bob, { operation: 'board.layout.set', nodes: grid.map(([key, x, y]) => ({ id: ids[key], x, y, at: new Date().toISOString() })) });

  // 9. bob looks at team activity now; what follows is new for him: a mention and two of the maintainer's edits.
  await bob.eval(async () => { await window.app.plugins.plugins['orbit-notify'].markVisit(); return true; });
  await syncAll(hosts, 1);
  const meeting = await readDisk(maint.device, seed.pages.meeting);
  const mentioned = meeting.replace('2. 日程共享交互稿定稿，周三前出第二版。', `2. 日程共享交互稿定稿，@${TEAM.names.bob} 周三前出第二版。`);
  if (mentioned === meeting) throw new Error('the meeting note has no line for the mention');
  await commitOld(maint, maint.device, { [seed.pages.meeting]: mentioned }, syncTitle(new Date(Date.now() - 15 * 60000), 1), 15 * 60000);
  await maint.eval(async (path, text) => { const vault = window.app.vault; if (!vault.getAbstractFileByPath(path)) await vault.create(path, text); return true; }, seed.pages.issues,
    `---\nadded: ${cal.today}\nupdated: ${cal.today}\nAuthor:\n  - maint\n---\n\n## 待修复\n\n- 邀请链接过期后，从通知点进来仍能打开日程详情。\n- 小组件在低电量模式下偶尔不刷新。\n\n## 已知限制\n\n- 只读用户看不到日程的附件。\n`);
  await maint.eval(async path => {
    const file = window.app.vault.getAbstractFileByPath(path);
    await window.app.vault.process(file, text => text.replace('- 30 秒的共享流程演示视频', '- 30 秒的共享流程演示视频（周四前剪好）\n- 用户群里的预告海报'));
    return true;
  }, seed.pages.plan);
  await sleep(1500);
  await syncAll(hosts, 2);
  // bob's notifications pick up the mention once the feed has read the new commits. Changes dated before bob's account
  // started count as read, so the mention and the edit of his page are marked unread, as fresh news is. bob has tested
  // his banners already, so the inbox shows no banner check.
  const rows = await until(async () => {
    await bob.eval(async () => { try { await window.app.plugins.plugins['orbit-notify'].api.refresh(); } catch {} return true; });
    const list = await bob.eval(async () => { try { return await window.app.plugins.plugins['orbit-notify'].api.request({ operation: 'notify.list' }); } catch (error) { return null; } });
    const found = (list?.activity || []).filter(row => row.kind === 'mention' || (row.kind === 'edit' && row.sender === 'maint'));
    return found.some(row => row.kind === 'mention') ? found : null;
  }, { tries: 30, wait: 2000, label: 'the mention in bob1\'s notifications' }).catch(error => { say(`note: ${error.message}`); return []; });
  await bob.eval(async ids => {
    const plugin = window.app.plugins.plugins['orbit-notify'];
    if (ids.length) await plugin.api.markRead(ids, false);
    plugin.confirmBanner?.(true);
    return true;
  }, rows.map(row => row.id));
  seed.mention = rows.find(row => row.kind === 'mention')?.id || '';
  say('seeded: names, owners, tasks, vote, reviews, thread, project, whiteboard, mention, edits');
  return seed;
}
