import { writeNote, waitSynced, pollUntil } from '../lib.mjs';

const STAMP = Date.now().toString(36);
const DIR = '产品与研发/生命周期对话框-' + STAMP;
const PAGE = DIR + '/对话框页.md', OTHER = DIR + '/链接页.md';
const IMAGE = 'Attachments/对话框图-' + STAMP + '.png';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHElEQVQ4jWP8z8DwnwEJMDFgAUYNGjVo1KBRAwBf2gIfq9x8AAAAAElFTkSuQmCC';
const request = (host, input) => host.eval(async input => {
  try { return { ok: true, value: await window.app.plugins.plugins['orbit-identity'].api.request(input) }; }
  catch (error) { return { ok: false, error: String(error?.message || error) }; }
}, input);
const theme = (host, dark) => host.eval(dark => { document.body.classList.toggle('theme-dark', dark); document.body.classList.toggle('theme-light', !dark); return true; }, dark);
const dialogOpen = host => host.eval(() => Boolean(document.querySelector('.modal.orbit-lifecycle-dialog [data-field="group-choice"]')));
const closeDialog = host => host.eval(() => { const button = document.querySelector('.modal.orbit-lifecycle-dialog .orbit-ui-modal-footer [data-action="cancel"]'); button?.click(); return Boolean(button); });

const MEASURE = () => {
  const modal = document.querySelector('.modal.orbit-lifecycle-dialog');
  const groups = [...modal.querySelectorAll('.orbit-identity-lifecycle-group')];
  const box = node => node ? node.getBoundingClientRect() : null;
  const out = groups.map(group => {
    const header = group.querySelector(':scope > .orbit-ui-group-header');
    const control = header.querySelector('[data-field="group-choice"]');
    const scope = header.querySelector('.orbit-identity-lifecycle-scope');
    const row = group.querySelector('.orbit-ui-row');
    const rowControl = row?.querySelector('[data-field="choice"]');
    const button = control?.querySelector('button'), rowButton = rowControl?.querySelector('button');
    return {
      key: group.dataset.key, top: box(group).top, bottom: box(group).bottom,
      control: control ? { label: control.getAttribute('aria-label'), height: box(button).height, font: getComputedStyle(button).fontSize, background: getComputedStyle(control).backgroundColor, shadow: getComputedStyle(control).boxShadow } : null,
      scope: scope ? { text: scope.textContent, hidden: scope.getAttribute('aria-hidden') } : null,
      headerLeft: box(header.querySelector('.orbit-ui-group-toggle')).left, rowLeft: row ? box(row).left : null,
      rowControl: rowButton ? { height: box(rowButton).height, font: getComputedStyle(rowButton).fontSize, background: getComputedStyle(rowControl).backgroundColor } : null,
    };
  });
  const order = [...modal.querySelectorAll('[role="radiogroup"]')].map(node => node.dataset.field + ':' + (node.dataset.group || node.dataset.key || ''));
  return { groups: out, order, width: modal.getBoundingClientRect().width };
};

export default {
  name: 'lifecycle-dialog', fixture: 'teamhub', devices: ['maint'], timeout: 600000,
  title: 'The archive and delete dialogs set the whole group\'s choice apart from each item\'s: a quieter control with a 整组 label, indented rows and spaced groups, in light and dark and at a narrow width',
  async run(ctx) {
    const { maint } = ctx.hosts;
    await waitSynced(maint);
    await maint.eval(async (image, base64) => { const vault = window.app.vault; if (!vault.getAbstractFileByPath('Attachments')) await vault.createFolder('Attachments').catch(() => {}); await vault.createBinary(image, Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer); return true; }, IMAGE, PNG);
    await writeNote(maint, PAGE, '# 对话框页\n\n@bob 请看这一段。\n\n![[' + IMAGE.split('/').pop() + ']]\n');
    await writeNote(maint, OTHER, '# 链接页\n\n见 [[对话框页]]。\n');
    for (const title of ['对话框 任务一', '对话框 任务二']) await request(maint, { operation: 'task.create', values: { title, links: [PAGE] } });
    await request(maint, { operation: 'workspace.scan' });
    const ready = await pollUntil(async () => { const impact = await request(maint, { operation: 'lifecycle.impact', paths: [PAGE] }); return impact.ok && impact.value.items.filter(item => item.kind === 'task').length >= 2 ? impact.value : null; }, { tries: 30, waitMs: 1000 });
    ctx.require(Boolean(ready), 'the impact lists the two tasks of the page');
    const before = await maint.eval(() => document.body.classList.contains('theme-dark'));
    ctx.defer(() => theme(maint, before));
    ctx.defer(() => maint.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {}));

    for (const [label, open] of [['archive', host => host.eval(path => { void window.app.plugins.plugins['orbit-identity'].archiveFromMenu([window.app.vault.getAbstractFileByPath(path)]); return true; }, PAGE)], ['delete', host => host.eval(path => { void window.app.fileManager.promptForDeletion(window.app.vault.getAbstractFileByPath(path)); return true; }, PAGE)]]) {
      await ctx.step('the ' + label + ' dialog', async () => {
        await open(maint);
        ctx.require(await pollUntil(() => dialogOpen(maint), { tries: 30, waitMs: 500 }), 'the ' + label + ' dialog opened');
        await new Promise(resolve => setTimeout(resolve, 600));
        for (const dark of [false, true]) {
          await theme(maint, dark);
          await new Promise(resolve => setTimeout(resolve, 300));
          const look = await maint.eval(MEASURE);
          const choosing = look.groups.filter(group => group.control && group.rowControl);
          ctx.check(label + (dark ? ' dark' : ' light') + ': every group with a choice carries a 整组 label hidden from screen readers and a control named after its group', choosing.length > 0 && choosing.every(group => group.scope?.hidden === 'true' && /\S/.test(group.scope.text) && group.control.label && group.control.label.length > 4), choosing.map(group => ({ key: group.key, scope: group.scope, label: group.control.label })));
          ctx.check(label + (dark ? ' dark' : ' light') + ': the group\'s control is smaller and quieter than a row\'s (lower, smaller text, no filled well)', choosing.every(group => group.control.height < group.rowControl.height && parseFloat(group.control.font) < parseFloat(group.rowControl.font) && group.control.background !== group.rowControl.background), choosing.map(group => ({ key: group.key, group: group.control, row: group.rowControl })));
          ctx.check(label + (dark ? ' dark' : ' light') + ': rows are indented from their group head and groups are spaced apart', look.groups.every(group => group.rowLeft === null || group.rowLeft - group.headerLeft >= 12) && look.groups.slice(1).every((group, index) => group.top - look.groups[index].bottom >= 10), look.groups.map(group => ({ key: group.key, indent: group.rowLeft === null ? null : Math.round(group.rowLeft - group.headerLeft), top: Math.round(group.top), bottom: Math.round(group.bottom) })));
          ctx.check(label + (dark ? ' dark' : ' light') + ': keyboard order is unchanged, each group\'s control comes before its rows', look.order[0]?.startsWith('group-choice'), look.order.slice(0, 6));
          await ctx.shot(maint, 'lifecycle-dialog-' + label + '-' + (dark ? 'dark' : 'light'));
        }
        await theme(maint, false);
        await maint.cdp.send('Emulation.setDeviceMetricsOverride', { width: 560, height: 820, deviceScaleFactor: 1, mobile: false });
        await new Promise(resolve => setTimeout(resolve, 500));
        const narrow = await maint.eval(MEASURE);
        ctx.check(label + ' narrow: at the dialog\'s narrow width the group head keeps its label and control on one line with the title', narrow.groups.every(group => !group.control || group.scope), { width: narrow.width, groups: narrow.groups.map(group => ({ key: group.key, scope: Boolean(group.scope) })) });
        await ctx.shot(maint, 'lifecycle-dialog-' + label + '-narrow');
        await maint.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
        await closeDialog(maint);
        await pollUntil(async () => !(await dialogOpen(maint)), { tries: 20, waitMs: 300 });
      });
    }
  },
};
