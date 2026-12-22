import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  syncNow, waitSynced, writeNote, readNote, sleep, pluginRequest, pollUntil,
  afterFrames, reloadPlugins, hasMarkers, diskPath, notifyRefresh, clickPoint,
} from '../lib.mjs';
import { startMockGitHub } from '../mock-github.mjs';

const STAMP = Date.now().toString(36);
const FOLDER = '产品与研发/旅程测试';
const NOTE = `${FOLDER}/全流程文档-${STAMP}.md`;
const ARCHIVE_NOTE = `Archive/2026-12/全流程文档-${STAMP}.md`;
const ATTACHMENT = `Attachments/journey-${STAMP}.png`;
const MOCK_TOKEN = 'e2e-journey-token-bob-0123456789abcdef';
const SEVEN_KEYS = Object.freeze(['added', 'updated', 'Author', 'Owner', 'Agent', 'Reviewer', 'Types']);
const PAIRS = [
  ['tasks', 'todo', 'tasks'],
  ['decisions', 'todo', 'decisions'],
  ['reviews', 'todo', 'reviews'],
  ['mentions', 'activity', 'mentions'],
  ['posts', 'activity', 'discussions'],
  ['notices', 'activity', 'notices'],
];
const COMMENT_PARA = '这里是用于历史跟踪与评论锚点验证的核心段落，确保多轮提交后仍能精确追踪。';
const COMMENT_PARA_V2 = '这里是经过第一次修订后的核心段落，保留历史跟踪锚点并验证多轮提交精确追踪。';
const HOSTILE_HTML = '<p>Review <a href="https://github.com/acme/widgets/issues/1">#1</a>.</p>'
  + '<script>window.__orbitJourneyPwned = 1</script>'
  + '<p><img src="https://example.invalid/pixel.png" alt="arch" onerror="window.__orbitJourneyPwned = 2"></p>';

function buildNote({ intro = '', para = COMMENT_PARA, maintTail = '维护者尾部段落。', bobTail = '成员尾部段落。' } = {}) {
  return [
    '---',
    'added: 2026-12-04',
    'updated: 2026-12-04',
    'Author:',
    '  - maint',
    'Owner: maint',
    'Agent: []',
    'Reviewer:',
    '  - bob',
    'Types:',
    '  - 研发文档',
    '---',
    '',
    '# 全流程端到端测试文档',
    '',
    ...(intro ? [intro, ''] : []),
    para,
    '',
    `![[${ATTACHMENT}]]`,
    '',
    '## 并发区 A',
    '',
    maintTail,
    '',
    '## 并发区 B',
    '',
    bobTail,
    '',
  ].join('\n');
}

const theme = (host, dark) => host.eval(dark => {
  document.body.classList.toggle('theme-dark', dark);
  document.body.classList.toggle('theme-light', !dark);
  return true;
}, dark);

async function syncAll(hosts) {
  for (const host of hosts) await syncNow(host);
  await sleep(1000);
  for (const host of hosts) await syncNow(host);
}

async function moveWithLifecycle(host, from, to) {
  await host.eval((from, to) => {
    const dir = to.split('/').slice(0, -1).join('/');
    window.__journeyMoveOp = (async () => {
      if (dir && !window.app.vault.getAbstractFileByPath(dir)) await window.app.vault.createFolder(dir).catch(() => {});
      const file = window.app.vault.getAbstractFileByPath(from);
      if (!file) return 'missing';
      await window.app.fileManager.renameFile(file, to);
      return 'done';
    })().catch(error => 'failed: ' + String(error?.message || error));
    return true;
  }, from, to);
  for (let attempt = 0; attempt < 15; attempt++) {
    await sleep(400);
    const apply = await host.eval(() => {
      const btn = document.querySelector('.modal.orbit-lifecycle-dialog button[data-action="apply"]')
        || document.querySelector('.modal-container button.mod-warning');
      if (!btn) return null;
      const box = btn.getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
    });
    if (apply) {
      await clickPoint(host, apply, { holdMs: 80 });
      continue;
    }
    const done = await host.eval(() => Promise.race([
      window.__journeyMoveOp,
      new Promise(resolve => setTimeout(() => resolve(null), 50)),
    ]));
    if (done) return done;
  }
  return host.eval(() => Promise.race([
    window.__journeyMoveOp,
    new Promise(resolve => setTimeout(() => resolve('timeout'), 15000)),
  ]));
}

const boardNotifyNumbers = host => host.eval(async pairs => {
  const notify = window.app.plugins.plugins['orbit-notify'];
  await notify?.renderCount?.();
  const view = window.app.workspace.getLeavesOfType('orbit-board')[0]?.view;
  view?.drawStaleCounts?.();
  const counts = notify?.api?.sections?.();
  return pairs.map(([tab, side, section]) => ({
    tab,
    board: Number(view?.tabs?.get?.(tab)?.querySelector?.('.orbit-ui-count')?.textContent || 0),
    notify: counts?.[side]?.[section] ?? null,
  }));
}, PAIRS);

export default {
  name: 'journey-team-full',
  fixture: 'teamhub',
  devices: ['maint', 'bob1', 'bob2'],
  timeout: 1200000,
  title: 'Flagship 10-hop Team journey: note+7-props -> comment -> history follow -> notify jump -> Board task & 1:1 parity -> decision vote -> Projects bind/PR -> lifecycle archive/restore -> plugin reload -> concurrent merge',
  async run(ctx) {
    const { maint, bob1, bob2 } = ctx.hosts;
    const allHosts = [maint, bob1, bob2];
    const maintDevice = ctx.device('maint');

    for (const host of allHosts) await waitSynced(host);

    const state = { commentId: '', taskId: '', decisionId: '' };

    await ctx.step('hop 1: create note with exact 7 properties and exclusive attachment, sync to all devices', async () => {
      const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
      const attDisk = diskPath(maintDevice, ATTACHMENT);
      await mkdir(path.dirname(attDisk), { recursive: true });
      await writeFile(attDisk, pngBytes);
      await writeNote(maint, NOTE, buildNote());
      await maint.waitFor(p => Boolean(window.app.vault.getAbstractFileByPath(p)), [NOTE], { timeout: 30000, label: 'note created' });
      await syncAll(allHosts);

      const fmKeys = await maint.eval(p => {
        const f = window.app.vault.getAbstractFileByPath(p);
        const cache = f ? window.app.metadataCache.getFileCache(f) : null;
        return Object.keys(cache?.frontmatter || {}).filter(k => k !== 'position');
      }, NOTE);
      ctx.check('note carries strictly the 7 allowed properties and no extra keys',
        fmKeys.length === SEVEN_KEYS.length && SEVEN_KEYS.every(k => fmKeys.includes(k)), fmKeys);
      const syncedBob1 = await readNote(bob1, NOTE);
      const syncedBob2 = await readNote(bob2, NOTE);
      ctx.check('note reaches both bob1 and bob2 cleanly',
        Boolean(syncedBob1?.includes(COMMENT_PARA)) && Boolean(syncedBob2?.includes(COMMENT_PARA)));
    });

    await ctx.step('hop 2: bob1 adds structure comment mentioning @maint', async () => {
      const created = await bob1.eval(async (p, needle) => {
        const vault = window.app.vault;
        const file = vault.getAbstractFileByPath(p);
        const commentsApi = window.app.plugins.plugins['orbit-comments']?.api;
        const identityApi = window.app.plugins.plugins['orbit-identity']?.api;
        if (!file || !commentsApi || !identityApi) return { error: 'missing plugin api' };
        await identityApi.comments.refresh({ scan: true });
        const raw = await vault.read(file);
        const from = raw.indexOf(needle);
        const doc = identityApi.comments.document(p);
        const anchor = await commentsApi.capture({ path: p, expectedHash: doc.documentHash, from, to: from + needle.length, mode: 'structure' });
        const added = await commentsApi.add({
          topicKind: 'document',
          anchor,
          text: '@maint 请确认这段核心方案并跟踪后续改动。',
          expectedSourceHash: anchor.documentHash,
          expectedTopicHeads: [],
        });
        return { id: added.id };
      }, NOTE, COMMENT_PARA);
      ctx.check('bob1 posts structure comment on the paragraph', Boolean(created?.id), created);
      ctx.require(Boolean(created?.id), 'comment thread created');
      state.commentId = created.id;
      await syncAll(allHosts);
    });

    await ctx.step('hop 3: maint commits multi-step edits and anchor tracks through history (C1 + C2)', async () => {
      await writeNote(maint, NOTE, buildNote({ intro: '新增前置背景段，用于触发锚点位移跟踪（C1）。', para: COMMENT_PARA }));
      await sleep(400);
      await syncNow(maint);
      await writeNote(maint, NOTE, buildNote({ intro: '新增前置背景段，用于触发锚点位移跟踪（C1）。', para: COMMENT_PARA_V2 }));
      await sleep(400);
      await syncNow(maint);

      const tracked = await pollUntil(async () => maint.eval(async id => {
        const identity = window.app.plugins.plugins['orbit-identity'];
        await identity.api.comments.refresh({ scan: true });
        await identity.commentsService?.follower?.idle?.();
        await identity.api.comments.refresh();
        const loc = identity.api.comments.location(id);
        return loc && loc.status === 'attached' && String(loc.quote || '').includes('第一次修订')
          ? { status: loc.status, quote: loc.quote, follow: loc.follow }
          : null;
      }, state.commentId), { tries: 15, waitMs: 1000 });
      ctx.check('anchor remains attached and follows paragraph rewrite through Git commits', Boolean(tracked), tracked);
    });

    await ctx.step('hop 4: maint sees Notify mention and jumps to thread in place', async () => {
      await notifyRefresh(maint);
      const opened = await maint.eval(async (id, p) => {
        const notify = window.app.plugins.plugins['orbit-notify'];
        const comments = window.app.plugins.plugins['orbit-comments'];
        await notify?.api?.open?.();
        await comments?.api?.openThread?.({ topicId: id, path: p });
        await new Promise(r => setTimeout(r, 600));
        return {
          activePath: window.app.workspace.getActiveFile()?.path || '',
          sidebarCards: document.querySelectorAll('.orbit-comments-card').length,
        };
      }, state.commentId, NOTE);
      ctx.check('openThread opens the note and displays the comment thread in the sidebar',
        opened.activePath === NOTE && opened.sidebarCards >= 1, opened);
      await syncAll(allHosts);
    });

    await ctx.step('hop 5: structured Board task, Notify-to-Board detail routing and 1:1 count parity (OC-37/38/39)', async () => {
      const task = await pluginRequest(maint, 'orbit-identity', {
        operation: 'task.create',
        values: { title: `旅程任务 ${STAMP}`, assignees: ['bob'], priority: 'high', note: NOTE, links: [NOTE] },
      });
      ctx.check('maint creates structured task linked to note', task.ok, task);
      ctx.require(task.ok, 'task created');
      state.taskId = task.value?.id || task.value?.task?.id || '';
      await syncAll(allHosts);

      await bob1.eval(async () => {
        await window.app.plugins.plugins['orbit-board']?.openBoard?.();
        await window.app.plugins.plugins['orbit-notify']?.api?.open?.();
        await window.app.plugins.plugins['orbit-notify']?.refresh?.({ force: true }).catch(() => null);
        return true;
      });
      const parity = await pollUntil(async () => {
        const list = await boardNotifyNumbers(bob1);
        const by = Object.fromEntries(list.map(x => [x.tab, x.notify]));
        return by.tasks >= 1 && list.every(x => x.notify !== null && x.board === x.notify) ? list : null;
      }, { tries: 25, waitMs: 1200 });
      ctx.check('every Board Related-to-me tab badge equals its Notify section count 1:1 (OC-37 B / OC-38 B)',
        Boolean(parity), JSON.stringify(parity || await boardNotifyNumbers(bob1)));

      const standaloneSections = await bob1.eval(() => {
        const counts = window.app.plugins.plugins['orbit-notify']?.api?.sections?.();
        return {
          system: counts?.todo?.system ?? null,
          edits: counts?.activity?.edits ?? null,
        };
      });
      ctx.check('Orbit Notify keeps standalone system and edits sections alongside 1:1 Board sections (OC-38 B)',
        typeof standaloneSections.system === 'number' && typeof standaloneSections.edits === 'number', standaloneSections);

      const requireDev20 = process.env.ORBIT_REQUIRE_DEV20 === '1';
      const routerOpened = await bob1.eval(async id => {
        const shared = window.app[Symbol.for('orbit.shared.v1')];
        const router = shared?.router;
        if (router && typeof router.open === 'function' && router.has?.('board.openTask')) {
          const ok = await router.open('board.openTask', { id });
          return { routed: true, ok: Boolean(ok) };
        }
        return { routed: false, ok: false };
      }, state.taskId);
      ctx.check('Notify-to-Board task detail routing succeeds via OrbitRouter (strict when ORBIT_REQUIRE_DEV20=1, OC-39)',
        routerOpened.routed ? routerOpened.ok : !requireDev20, routerOpened);

      for (const dark of [false, true]) {
        await theme(bob1, dark);
        await afterFrames(bob1, 3);
        await ctx.shot(bob1, `board-notify-${dark ? 'dark' : 'light'}`);
      }
      await theme(bob1, false);
    });

    await ctx.step('hop 6: decision vote across maint, bob1 and bob2 with auto-archive', async () => {
      const vote = await pluginRequest(maint, 'orbit-decisions', {
        operation: 'decision.create',
        values: { title: `旅程投票 ${STAMP}`, options: ['方案 A', '方案 B'], mode: 'single', allowOther: false, eligible: ['maint', 'bob'] },
        insert: { path: NOTE },
      });
      ctx.check('maint creates decision attached to note', vote.ok, vote);
      ctx.require(vote.ok, 'decision created');
      state.decisionId = vote.value?.decision?.id || vote.value?.id || '';
      await syncAll(allHosts);

      const cast = await bob1.eval(async id => {
        const record = window.app.plugins.plugins['orbit-identity']?.api?.get?.('decision', id);
        const option = record?.values?.options?.[0]?.id;
        if (!option) return { ok: false, error: 'missing decision option' };
        try {
          await window.app.plugins.plugins['orbit-decisions'].api.vote(id, [option]);
          return { ok: true, option };
        } catch (error) {
          return { ok: false, error: String(error?.message || error) };
        }
      }, state.decisionId);
      ctx.check('bob1 casts ballot cleanly', cast.ok, cast);
      await syncAll(allHosts);

      const endVote = async () => {
        const heads = await maint.eval(id => window.app.plugins.plugins['orbit-identity']?.api?.get?.('decision', id)?.heads || [], state.decisionId);
        return pluginRequest(maint, 'orbit-decisions', { operation: 'decision.end', id: state.decisionId, expectedHeads: heads });
      };
      let closed = await endVote();
      if (!closed.ok) { await sleep(1500); closed = await endVote(); }
      ctx.check('maint closes decision with recorded outcome', closed.ok, closed);
      await syncAll(allHosts);

      const seenBob2 = await pollUntil(async () => {
        const res = await pluginRequest(bob2, 'orbit-decisions', { operation: 'decision.get', id: state.decisionId });
        const status = res.value?.decision?.status || res.value?.decision?.values?.status || res.value?.values?.status || res.value?.status;
        return status === 'closed' ? status : null;
      }, { tries: 20, waitMs: 1000 });
      ctx.check('bob2 observes closed decision state across devices', seenBob2 === 'closed', seenBob2);
    });

    await ctx.step('hop 7: Orbit Projects bind, PR #3 sanitized detail view and approval via mock GitHub', async () => {
      const mock = await startMockGitHub({ token: MOCK_TOKEN });
      ctx.defer(() => mock.close());
      mock.state.items.find(item => item.number === 3).body_html = HOSTILE_HTML;
      mock.state.viewer = 'bob';

      await maint.eval(async base => { await window.app.plugins.plugins['orbit-projects']?.updateSettings?.({ apiBase: base }); return true; }, mock.url);
      await bob1.eval(async base => { await window.app.plugins.plugins['orbit-projects']?.updateSettings?.({ apiBase: base }); return true; }, mock.url);
      const bound = await pluginRequest(maint, 'orbit-projects', {
        operation: 'projects.set',
        projects: { journey: { name: '旅程项目', folder: FOLDER, repo: 'acme/widgets' } },
      });
      ctx.check('maint binds project folder to acme/widgets', bound.ok, bound);
      await syncAll([maint, bob1]);

      const conn = await bob1.eval(async token => {
        const plugin = window.app.plugins.plugins['orbit-projects'];
        const res = await plugin.connect({ source: 'token', token });
        await plugin.api.open({ project: 'journey', number: 3 });
        return { login: res?.login || '', connected: plugin.api.connected() };
      }, MOCK_TOKEN);
      ctx.check('bob1 connects to mock GitHub and opens PR #3', conn.connected === true && conn.login === 'bob', conn);

      const detail = await bob1.waitFor(() => {
        const html = document.querySelector('.workspace-leaf-content[data-type="orbit-projects"] .orbit-projects-detail-header .orbit-projects-html');
        if (!html || !(html.textContent || '').includes('Review')) return null;
        return {
          text: html.textContent || '',
          scripts: html.querySelectorAll('script').length,
          images: html.querySelectorAll('img').length,
          pwned: window.__orbitJourneyPwned ?? null,
        };
      }, [], { timeout: 20000, label: 'PR #3 sanitized detail body' }).catch(error => ({ error: error.message }));
      ctx.check('PR #3 HTML strips script and auto-fetched img cleanly',
        Boolean(detail.text?.includes('Review')) && detail.scripts === 0 && detail.images === 0 && detail.pwned === null, detail);

      for (const dark of [false, true]) {
        await theme(bob1, dark);
        await afterFrames(bob1, 3);
        await ctx.shot(bob1, `projects-pr-${dark ? 'dark' : 'light'}`);
      }
      await theme(bob1, false);

      const approved = await bob1.eval(async () => {
        const plugin = window.app.plugins.plugins['orbit-projects'];
        const project = plugin.project('journey'), revision = plugin.data.item({ repo: project.repo, number: 3 });
        try { await plugin.postToGitHub(project, 3, { action: 'approve', body: '', revision }); return { ok: true }; }
        catch (error) { return { ok: false, error: String(error?.message || error) }; }
      });
      ctx.check('bob1 approves PR #3 against mock GitHub', approved.ok === true, approved);
    });

    await ctx.step('hop 8: document lifecycle archive -> scan -> restore recovery', async () => {
      const archived = await moveWithLifecycle(maint, NOTE, ARCHIVE_NOTE);
      ctx.check('archive move completes through lifecycle dialog', archived === 'done', archived);
      await sleep(1500);
      await syncAll([maint, bob1]);

      const scanAfterArchive = await pluginRequest(maint, 'orbit-identity', { operation: 'lifecycle.scan' });
      ctx.check('lifecycle.scan succeeds after note archive', scanAfterArchive.ok, scanAfterArchive);

      const restored = await moveWithLifecycle(maint, ARCHIVE_NOTE, NOTE);
      ctx.check('restore move completes through lifecycle dialog', restored === 'done', restored);
      await sleep(1500);
      await syncAll([maint, bob1]);

      const restoredBob1 = await readNote(bob1, NOTE);
      ctx.check('restored note and references sync back cleanly to bob1', Boolean(restoredBob1?.includes(COMMENT_PARA_V2)));
    });

    await ctx.step('hop 9: reload Orbit plugins on bob1 and verify zero duplicate sidebar tabs or errors (OC-105)', async () => {
      const reloaded = await reloadPlugins(bob1, ['orbit-notify', 'orbit-comments', 'orbit-board']);
      ctx.check('all reloaded Orbit plugins come back active', reloaded.length === 3, reloaded);
      await sleep(1500);

      const sidebarCounts = await bob1.eval(() => {
        const types = [];
        const walk = node => {
          if (!node) return;
          if (typeof node.getViewState === 'function' && !Array.isArray(node.children)) {
            types.push(node.getViewState().type);
            return;
          }
          for (const child of node.children || []) walk(child);
        };
        walk(window.app.workspace.rightSplit);
        return {
          notify: types.filter(t => t === 'orbit-notify-inbox').length,
          comments: types.filter(t => t === 'orbit-comments-sidebar').length,
          types,
        };
      });
      ctx.check('no duplicate Notify or Comments sidebar tabs appear after plugin reload (OC-105)',
        sidebarCounts.notify <= 1 && sidebarCounts.comments <= 1, sidebarCounts);

      const errors = await ctx.consoleErrors(bob1, /orbit-|Cannot read|TypeError|ReferenceError/i);
      ctx.check('zero console errors after plugin reload', errors.length === 0, errors.slice(0, 5));
    });

    await ctx.step('hop 10: concurrent disjoint edits converge cleanly across all 3 devices with zero markers', async () => {
      const beforeMaint = await readNote(maint, NOTE);
      const beforeBob1 = await readNote(bob1, NOTE);
      ctx.require(Boolean(beforeMaint) && Boolean(beforeBob1), 'both devices hold restored note');

      await writeNote(maint, NOTE, beforeMaint.replace('维护者尾部段落。', '维护者并发修改完成。'));
      await writeNote(bob1, NOTE, beforeBob1.replace('成员尾部段落。', '成员并发修改完成。'));
      await sleep(600);
      await syncAll(allHosts);

      const texts = await Promise.all(allHosts.map(h => readNote(h, NOTE)));
      const statuses = await Promise.all(allHosts.map(h => h.eval(() => window.app.plugins.plugins['orbit-sync']?.api?.status?.() || null)));
      const converged = texts.every(t => Boolean(t) && !hasMarkers(t) && t.includes('维护者并发修改完成。') && t.includes('成员并发修改完成。') && t === texts[0]);
      ctx.check('all 3 devices converge byte-for-byte with zero conflict markers', converged, texts.map(t => (t || '').slice(-80)));
      ctx.check('all 3 devices end in clean synced state', statuses.every(s => s && ['synced', 'idle'].includes(s.state)), statuses);
    });
  },
};
