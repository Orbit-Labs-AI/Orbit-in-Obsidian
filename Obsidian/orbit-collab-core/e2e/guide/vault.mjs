// The team vault of the guide's screenshots: a small, invented product team (轻舟, a shared calendar app) at work, in
// the TeamHub shape of the `teamhub` fixture. Nothing here is real: the people, the product, the repository and every
// sentence are made up. Dates are relative to the day of the run, so the pictures look current whenever they are made.
//
// writeTeamVault(env) runs before any Obsidian starts. In the maintainer's clone it keeps the fixture's bootstrap commit
// (sync.json, written by the default maintainer that Orbit Sync trusts) but dates it a month back, replaces the
// fixture's test notes with the team's pages, writes the history as Orbit Sync would have (one commit per save, by the
// member who saved, over three weeks), force-pushes the temporary remote and resets every other clone to it. It also
// writes Identity's device settings, so member folders are created where TeamHub keeps them.
import { mkdir, writeFile, rm, readdir, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { git, noreply, BOOTSTRAP } from '../env.mjs';

const DAY = 86400000;
const pad = n => String(n).padStart(2, '0');
// The local calendar day `offset` days from `base`, as YYYY-MM-DD.
export function day(base, offset = 0) { const d = new Date(base.getTime() + offset * DAY); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
// A local time on that day.
function at(base, offset, hour, minute = 0) { const d = new Date(base.getTime() + offset * DAY); d.setHours(hour, minute, 0, 0); return d; }
// The Monday of the week that holds `base` (the team's weekly meeting), and the Friday after it (the release).
function mondayOffset(base) { return -((base.getDay() + 6) % 7); }
function fridayOffset(base) { const left = (5 - base.getDay() + 7) % 7; return left || 7; }

export const TEAM = Object.freeze({
  // Display names the members give themselves on their member cards (the fixture's logins stay).
  names: { maint: '林知远', bob: '周小满' },
  project: '产品与研发/轻舟日程',
  repo: 'lightboat-studio/calendar-ios',
});

// Every date the pages, tasks and pictures use, from the day of the run.
export function calendar(now = new Date()) {
  const monday = mondayOffset(now), friday = fridayOffset(now);
  return {
    now, monday, friday,
    today: day(now), meeting: day(now, monday), lastMeeting: day(now, monday - 7), release: day(now, friday),
    sprint: day(now, -4), research: day(now, -1),
    due: offset => day(now, offset),
  };
}

const fm = (lines, body) => `---\n${lines.join('\n')}\n---\n\n${body}`;
const human = (added, updated, authors, extra = []) => [`added: ${added}`, `updated: ${updated}`, 'Author:', ...authors.map(login => `  - ${login}`), ...extra];
const agentPage = (date, tag, reviewer) => [`added: ${date}`, `updated: ${date}`, 'Author: []', 'Agent:', '  - Claude-Code:claude-opus-5-5', 'origin: agent', 'status: review',
  'orbit_reviewers:', `  - ${reviewer}`, 'tags:', `  - ${tag}`];

// The fixture's test content that the team vault replaces (paths in the teamhub fixture of env.mjs).
const FIXTURE_NOTES = ['公司/会议记录/2026-11-01-周会.md', '团队/分工.md', '知识与指南/使用说明.md', '产品与研发/示例项目', '产品与研发/协作测试', '市场与增长/推广计划.md',
  'Archive/项目', 'Memory/Members/bob.md'];

// Obsidian's core plugin list as a fresh vault of Obsidian 1.15 writes it, without Obsidian Sync (the team syncs through
// Git). The team vault holds it from the start, so no device writes a team file of its own at its first start (a
// member's write would be set aside as a copy).
const CORE_PLUGINS = { 'file-explorer': true, 'global-search': true, switcher: true, graph: true, backlink: true, canvas: true, 'outgoing-link': true, 'tag-pane': true,
  footnotes: false, properties: true, 'page-preview': true, 'daily-notes': true, templates: true, 'note-composer': true, 'command-palette': true, 'slash-command': false,
  'editor-status': true, bookmarks: true, 'zk-prefixer': false, 'random-note': false, outline: true, 'word-count': true, slides: false, 'audio-recorder': false, workspaces: false,
  'file-recovery': true, publish: false, sync: false, bases: true, webviewer: false };

// The pages of the vault, as versions: [{ at, by, files: { path: text } }], oldest first. The first version is the
// maintainer's set-up of the vault (agent files, team settings, Obsidian's appearance and the first pages).
function history(now = new Date(), { theme = 'light' } = {}) {
  const c = calendar(now), d = offset => day(now, offset), P = TEAM.project;
  const req = (updated, authors, parts) => fm(human(d(-20), updated, authors, ['orbit_owner: maint']), parts.join('\n'));
  const reqBackground = ['## 背景', '', '用户反馈里最常见的一条是“全家人的安排对不上”。现在每个人只能看自己的日程，接送孩子、复诊这类事要在聊天里反复确认。', '',
    '## 目标', '', '- 一个人建的日程，可以分享给家人或小团队一起看、一起改。', '- 对方不用先注册，打开邀请链接就能看到日程。', '',
    '## 方案', '', '1. 日程详情页增加“共享”按钮，生成邀请链接。', '2. 对方打开链接后可以只读查看，登录后可以申请编辑。', '3. 日程的创建者可以随时收回链接。', ''];
  const reqLinks = ['## 邀请链接的规则', '', '- 链接默认 7 天有效，创建者可以改成 1 天或永久。', '- 过期的链接打开后显示“链接已过期，请联系分享人”，不显示日程内容。',
    '- 同一个日程最多同时有 3 个有效链接。', ''];
  const reqDesign = ['## 交互', '', '- 共享按钮放在日程详情页右上角，和“编辑”并排。', '- 邀请弹窗先展示链接，再给出有效期选项，少一步操作。',
    '- 交互稿见 [[交互稿说明 - 日程共享]]。', ''];
  // The latest version rewords one line of 交互 besides adding 待确认, so its diff has a removed line and changed words.
  const reqDesignNow = reqDesign.map(line => (line.startsWith('- 邀请弹窗') ? '- 邀请弹窗先展示链接和二维码，再给出有效期选项。' : line));
  const reqOpen = ['## 待确认', '', '- 收回链接后，对方已经保存到本地的日程要不要一起删除？', '- 只读用户能不能看到日程的备注？', ''];
  const meeting = (date, lines) => fm(human(date, date, ['maint']), lines.join('\n'));
  const setup = {
    'README.md': '# 轻舟 team vault\n\nThe shared Obsidian vault of the 轻舟 team. People write in the function folders; agents keep their files in the folders that `AGENTS.md` lists.\n',
    'AGENTS.md': '# Agent entry\n\nRead `Guides/README.md` first. Write pages for people only when a member asks, and only in the folder they name.\n',
    'Guides/README.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`], '# Guides\n\n- `01-writing.md`: how agents write pages for people.\n- `02-releases.md`: the release checklist and who signs it off.\n'),
    'Guides/01-writing.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`], '# Writing pages for people\n\nWrite in Chinese, in short plain sentences. Start with what the reader must do.\n'),
    'Guides/02-releases.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`], '# Releases\n\nEvery release has a checklist in the project folder. The release owner signs it off in the weekly meeting.\n'),
    'Memory/README.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`], '# Memory\n\nWhat agents know about the team, its members and its projects.\n'),
    'Memory/Members/maint.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`], '# maint\n\nProduct lead and maintainer of the vault. Prefers decisions written as votes in the weekly meeting note.\n'),
    'Memory/Members/bob.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`], '# bob\n\nDesigner and iOS developer. Prefers short summaries with links to the design notes.\n'),
    'Memory/Projects/qingzhou.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`], '# 轻舟日程\n\nShared calendar app for families and small teams. Version 1.4 adds sharing by invitation link.\n'),
    'Tools/README.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`], '# Tools\n\nThe shared Obsidian settings live in `obsidian/`.\n'),
    'Attachments/README.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`], '# Attachments\n\nImages and files that pages link to.\n'),
    'Collaboration/README.md': fm([`added: ${d(-30)}`, `updated: ${d(-30)}`, 'workspace: agent'], '# Collaboration records\n\nWritten by the Orbit plugins. Do not edit by hand.\n'),
    'Archive/2026 Q3/官网改版旧稿.md': fm(human(d(-60), d(-45), ['maint']), '## 首页标语\n\n- 轻舟日程，安排好每一天。\n'),
    '.obsidian/appearance.json': JSON.stringify({ nativeMenus: false, theme: theme === 'dark' ? 'obsidian' : 'moonstone' }, null, 2) + '\n',
    '.obsidian/core-plugins.json': JSON.stringify(CORE_PLUGINS, null, 2) + '\n',
    // Orbit Split View's shared settings: the fixture's, with TeamHub's eight function folders in the switcher.
    'Tools/obsidian/plugins/orbit-split-explorer.json': JSON.stringify({ property: 'workspace', language: 'zh', rules: ['AGENTS.md', '/Archive'], labels: true, position: 'below', moves: 'vault', showHidden: false,
      hiddenSection: 'agent', hidden: [], layout: 'panes', switcher: '公司 = building-2\n团队 = users-round\n知识与指南 = library\n\n产品与研发 = flask-conical\n市场与增长 = trending-up\n商务与销售 = handshake\n品牌与设计 = palette\n其他职能 = shapes',
      memberRoot: '团队', newestFirst: true, hiddenExtensions: ['json'] }, null, 2) + '\n',
    // Identity's team settings: member folders under 团队/ as in TeamHub, the weekly folder inside each member folder,
    // and the full guide behind the first-run guide's "完整指南".
    'Tools/obsidian/plugins/orbit-identity.json': JSON.stringify(IDENTITY_SETTINGS, null, 2) + '\n',
    '公司/季度目标/2026 Q4.md': fm(human(d(-30), d(-30), ['maint']), ['本季度围绕“轻舟日程” 1.4 和 1.5 两个版本推进，目标按优先级排列。', '', '## 目标', '',
      '1. 日程共享上线：家庭和小团队可以用邀请链接共享日程。', '2. 稳定性：崩溃率降到 0.2% 以下，小组件刷新延迟不超过 1 分钟。', '3. 增长：应用商店评分保持 4.7 以上，完成两次版本推广。', '',
      '## 这季度不做', '', '- 网页版：放到明年一季度再评估。', '- 企业日历同步：等日程共享的数据稳定后再排期。', ''].join('\n')),
    '团队/分工.md': fm(human(d(-30), d(-30), ['maint']), ['- 林知远：产品规划、版本发布、TeamHub 维护', '- 周小满：交互设计、iOS 前端、应用商店素材', '', '## 值班', '',
      '- 每周一上午看崩溃报告，由当周的发版负责人处理。', '- 用户反馈汇总在 [[用户反馈汇总]]，每周三清一次。', ''].join('\n')),
    '团队/用户反馈汇总.md': fm(human(d(-30), d(-30), ['maint']), ['## 本周', '', '- 希望能和家人共享日程（7 条）', '- 小组件有时不刷新（4 条）', '- 深色模式下日期选择器看不清（2 条）', ''].join('\n')),
    '知识与指南/工作约定.md': fm(human(d(-30), d(-30), ['maint']), ['- 需求先写进 `产品与研发/轻舟日程/`，在周会上过一遍再排进看板。', '- 每个任务只有一个负责人；需要别人帮忙时，拆成子任务交给对方。',
      '- 交互稿和图标放 `品牌与设计/`，定稿后再贴进需求文档。', '- 发版前一天冻结代码，只修阻塞问题。', ''].join('\n')),
    '知识与指南/开发环境搭建.md': fm(human(d(-30), d(-30), ['maint']), ['## iOS', '', '1. 安装 Xcode 和 CocoaPods。', '2. 克隆 `calendar-ios` 仓库，运行 `pod install`。',
      '3. 用 `轻舟-Dev` 这个 scheme 运行，测试账号找林知远要。', '', '## 常见问题', '', '- 编译时报签名错误：在 Signing 里换成自己的开发者账号。', '- 模拟器收不到推送：用真机测，或在调试菜单里发一条本地通知。', ''].join('\n')),
    '知识与指南/TeamHub 工作指南/新手指南.md': fm(human(d(-30), d(-30), ['maint']), '新成员第一天要知道的事：身份、同步、三栏、提及与评论、投票、看板和任务。\n'),
    [`${P}/需求说明 - 日程共享.md`]: req(d(-20), ['maint'], reqBackground),
    '市场与增长/应用商店文案.md': fm(human(d(-25), d(-25), ['maint']), ['## 标题', '', '轻舟日程 - 和家人一起安排每一天', '', '## 简介', '', '日程、提醒和小组件，一个应用就够了。', ''].join('\n')),
    '商务与销售/渠道合作.md': fm(human(d(-28), d(-28), ['maint']), ['## 进行中', '', '- 两家亲子早教机构：在家长群里推荐日程共享，试点一个月。', '- 一家健身工作室：会员课程表导入日程。', '',
      '## 下一步', '', '- 试点结束后整理数据，再决定要不要做机构版。', ''].join('\n')),
    '其他职能/报销与采购.md': fm(human(d(-29), d(-29), ['maint']), ['- 测试机、软件订阅等采购，先在看板建任务，写清金额和用途。', '- 报销每月 25 日前提交，附发票照片。', ''].join('\n')),
  };
  return [
    { at: at(now, -30, 10, 12), by: 'maint', files: setup },
    { at: at(now, -18, 15, 40), by: 'bob', files: { '品牌与设计/图标与配色 2.0.md': fm(human(d(-18), d(-18), ['bob']), ['## 配色', '', '- 主色从深蓝改为湖蓝，按钮和链接统一用主色。', '- 深色模式的背景用 #1E1F24，不用纯黑。', '',
      '## 图标', '', '- 应用图标保留小舟造型，线条加粗 1px，小尺寸下更清楚。', ''].join('\n')) } },
    { at: at(now, -12, 11, 5), by: 'maint', files: { [`${P}/需求说明 - 日程共享.md`]: req(d(-12), ['maint'], [...reqBackground, ...reqLinks]) } },
    { at: at(now, -9, 17, 30), by: 'maint', files: { [`公司/会议记录/${c.lastMeeting} 周会.md`]: meeting(c.lastMeeting, ['> 参会：林知远、周小满', '', '## 上周进展', '',
      '- 日程共享的需求定稿，进入设计。', '- 1.3.2 修复版已上线，崩溃率回到 0.4%。', '', '## 本周重点', '', '1. 日程共享交互稿第一版（周小满）。', '2. 邀请链接接口联调（林知远）。', '']) } },
    { at: at(now, -8, 14, 20), by: 'bob', files: { [`${P}/设计/交互稿说明 - 日程共享.md`]: fm(human(d(-8), d(-8), ['bob']), ['## 页面', '', '1. 日程详情：右上角新增“共享”按钮。',
      '2. 邀请弹窗：链接、复制按钮、有效期（1 天 / 7 天 / 永久）。', '3. 已共享列表：显示谁打开过链接，可以逐个移除。', '', '## 待定', '', '- 链接过期页的插图，等新插画。', ''].join('\n')) } },
    { at: at(now, -7, 10, 45), by: 'maint', files: { [`${P}/接口/邀请链接接口.md`]: fm(human(d(-7), d(-7), ['maint']), ['## 创建链接', '', '`POST /v1/schedules/{id}/invites`，返回 `{ url, expiresAt }`。', '',
      '## 收回链接', '', '`DELETE /v1/invites/{token}`，收回后再打开链接返回 410。', ''].join('\n')) } },
    { at: at(now, -6, 16, 10), by: 'bob', files: { [`${P}/需求说明 - 日程共享.md`]: req(d(-6), ['maint', 'bob'], [...reqBackground, ...reqLinks, ...reqDesign]) } },
    { at: at(now, -5, 11, 30), by: 'maint', files: { [`${P}/发布检查清单 1.4.md`]: fm(human(d(-5), d(-5), ['maint']), [`提审日期：${c.release}（周五），审核通过后分批上线。`, '',
      '日程共享的代码在这个拉取请求里：', '', `[${TEAM.repo}#15|480](https://github.com/${TEAM.repo}/pull/15 "card")`, '', '## 提审前', '',
      '1. 版本号改为 1.4.0，构建号加一', '2. 隐私说明补上“日程共享”的数据用途', '3. 应用商店截图换成新配色', '4. 更新说明（中英文）', '5. 回归测试：日程创建、提醒、小组件、共享', '',
      '## 上线后', '', '1. 第一天每两小时看一次崩溃报告', '2. 应用商店评论里和共享有关的问题，记到用户反馈汇总', '3. 下周一周会复盘', ''].join('\n')) } },
    { at: at(now, -4, 19, 2), by: 'maint', files: { [`${P}/迭代记录/${c.sprint} Sprint 21 回顾.md`]: fm(agentPage(c.sprint, 'orbit/log', 'bob'), ['> [!danger] Agent 撰写 · 待 bob 审阅', '',
      '## 完成', '', '- 日程共享：生成邀请链接、只读查看、收回链接。', '- 小组件改为系统调度刷新，平均延迟从 5 分钟降到 40 秒。', '', '## 没完成', '', '- 链接过期页：等插画。',
      '- 推送文案：中英文各差两条。', '', '## 下个迭代', '', '- 提交 1.4 审核，跟进审核意见。', ''].join('\n')) } },
    { at: at(now, -3, 15, 15), by: 'bob', files: { '市场与增长/应用商店文案.md': fm(human(d(-25), d(-3), ['maint', 'bob']), ['## 标题', '', '轻舟日程 - 和家人一起安排每一天', '', '## 简介', '',
      '日程、提醒和小组件，一个应用就够了。', '', '## 1.4 更新说明', '', '- 新增日程共享：发一个链接，家人就能看到你的安排。', '- 小组件刷新更及时。', '- 修复了一些问题。', ''].join('\n')) } },
    { at: at(now, -2, 10, 20), by: 'maint', files: { [`${P}/需求说明 - 日程共享.md`]: req(d(-2), ['maint', 'bob'], [...reqBackground, ...reqLinks, ...reqDesignNow, ...reqOpen]) } },
    { at: at(now, Math.min(c.monday, -1), 18, 5), by: 'maint', files: {
      [`公司/会议记录/${c.meeting} 周会.md`]: meeting(c.meeting, ['> 参会：林知远、周小满', '', '## 上周进展', '', '- 日程共享的邀请流程已经联调通过，剩下过期链接的处理。',
        '- 1.4 测试版的崩溃率降到 0.3%，主要问题在小组件刷新。', '', '## 本周重点', '', `1. 1.4 版本周五提交审核，检查清单见 [[发布检查清单 1.4]]。`, '2. 日程共享交互稿定稿，周三前出第二版。',
        '3. 应用商店截图换成新配色。', '', '## 待决定', '', '- 1.4 什么时候提审：周五照常提审，还是等推送文案改完再提？', '']),
      '市场与增长/1.4 发布推广计划.md': fm(human(d(-1), d(-1), ['maint']), ['## 时间', '', '- 周五提审，预计下周二上线。', '- 上线当天发公众号文章和社区帖子。', '', '## 素材', '',
        '- 应用商店截图：新配色，5 张', '- 公众号文章：《和家人一起安排每一天》', '- 30 秒的共享流程演示视频', '', '## 渠道', '', '- 公众号、小红书、用户群', ''].join('\n')) } },
    { at: at(now, -1, 21, 40), by: 'maint', files: { [`${P}/Agent 调研/${c.research} 日程共享竞品调研.md`]: fm(agentPage(c.research, 'orbit/agent', 'bob'), ['> [!danger] Agent 撰写 · 待 bob 审阅', '',
      '## 结论', '', '- 常见的做法是“邀请链接 + 账号”两步：链接负责第一次触达，长期协作靠账号。', '- 链接有效期多在 7 到 30 天之间；提供永久链接的产品很少，而且默认关闭。', '',
      '## 建议', '', '- 保留 7 天的默认有效期，永久链接放进高级选项。', '- 过期页给出“联系分享人”的按钮，而不是只有一句提示。', ''].join('\n')) } },
  ];
}

// Identity's settings that TeamHub uses (team settings, also written to each device before its first start).
const IDENTITY_SETTINGS = Object.freeze({ memberRoot: '团队', weeklyFolder: '{member}/周报', guidePage: '知识与指南/TeamHub 工作指南/新手指南.md' });

// Orbit Sync's commit title for a save: "docs(sync): 2026-11-10 18:05:00 +08:00 · 2 files".
export function syncTitle(date, count) {
  const offset = -date.getTimezoneOffset(), sign = offset >= 0 ? '+' : '-', abs = Math.abs(offset);
  return `docs(sync): ${day(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)} · ${count} ${count === 1 ? 'file' : 'files'}`;
}

async function removeEmptyFolders(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === '.git' || entry.name === '.obsidian') continue;
    const child = path.join(dir, entry.name);
    await removeEmptyFolders(child);
    if (!(await readdir(child)).length) await rmdir(child);
  }
}

export async function writeTeamVault(env, { now = new Date(), theme = 'light' } = {}) {
  const maint = env.devices.find(device => device.login === env.maintainer);
  if (!maint) throw new Error('The guide needs the maintainer device');
  const g = (args, extra = {}) => git(maint.vault, args, maint.home, extra);
  const as = (login, date) => ({ GIT_AUTHOR_NAME: login, GIT_AUTHOR_EMAIL: noreply(login), GIT_COMMITTER_NAME: login, GIT_COMMITTER_EMAIL: noreply(login),
    GIT_AUTHOR_DATE: date.toISOString(), GIT_COMMITTER_DATE: date.toISOString() });
  const versions = history(now, { theme });
  // The bootstrap commit again, a month back: same tree, message and author (Orbit Sync's trust rule needs that author).
  const boot = (await g(['rev-list', '--max-parents=0', 'HEAD'])).trim();
  const message = (await g(['log', '-1', '--format=%B', boot])).trim();
  const rebooted = (await g(['commit-tree', `${boot}^{tree}`, '-m', message], as(BOOTSTRAP, new Date(versions[0].at.getTime() - 3600000)))).trim();
  await g(['reset', '-q', '--soft', rebooted]);
  for (const rel of FIXTURE_NOTES) await rm(path.join(maint.vault, ...rel.split('/')), { recursive: true, force: true });
  await removeEmptyFolders(maint.vault);
  for (const version of versions) {
    for (const [rel, text] of Object.entries(version.files)) {
      const file = path.join(maint.vault, ...rel.split('/'));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
    }
    await g(['add', '-A']);
    const count = (await g(['diff', '--cached', '--name-only'])).split('\n').filter(Boolean).length;
    await g(['commit', '-q', '-m', syncTitle(version.at, count)], as(version.by, version.at));
  }
  await g(['push', '-q', '--force', 'origin', 'collab']);
  for (const device of env.devices) {
    if (device !== maint) { await git(device.vault, ['fetch', '-q', 'origin'], device.home); await git(device.vault, ['reset', '-q', '--hard', 'origin/collab'], device.home); }
    const settings = path.join(device.vault, '.obsidian', 'plugins', 'orbit-identity', 'data.json');
    await writeFile(settings, JSON.stringify(IDENTITY_SETTINGS, null, 2) + '\n');
  }
  return { commits: versions.length, head: (await g(['rev-parse', 'HEAD'])).trim() };
}
