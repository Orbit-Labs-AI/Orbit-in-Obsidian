// Orbit Sync: the sync status panel (the status bar is in start.mjs).
import { command, waitFor, byText, layout } from '../ui.mjs';

// Selectors of this shot: Sync's panel (orbit-sync/src/plugin.js SyncPanel).
const S = {
  panel: '.modal.orbit-sync-panel',
  title: '.modal.orbit-sync-panel .orbit-sync-panel-head',
  now: '.modal.orbit-sync-panel .orbit-ui-modal-footer button.mod-primary',
  pause: byText('.modal.orbit-sync-panel .orbit-ui-modal-footer button', '暂停 1 小时'),
};

export default [
  {
    id: 'sync-panel', title: '同步状态', device: 'bob1',
    async prepare({ host }) { await command(host, 'orbit-sync:open-status'); await waitFor(host, S.panel, { label: 'the sync panel' }); },
    // The maintainer's sidebars become the team layout while the run seeds, so bob's panel may say that a new team
    // layout applies at the next start; that notice is not what this picture teaches.
    hide: ['.orbit-sync-panel-notice'],
    steps: [
      { target: S.title, text: '标题是当前状态，下面是分支和上次同步的时间。' },
      { target: S.pause, text: '需要暂时不共享时点“暂停 1 小时”；暂停期间你的修改不会发给别人。' },
      { target: S.now, text: '点“立即同步”马上同步一次，平时不用点。' },
    ],
    clip: S.panel, alone: true,
  },
];
