import path from 'node:path';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { writeNotes, installBuild, device, launch, viewport, theme, axTree, sleep, PLUGINS } from '../harness.mjs';

const require = createRequire(import.meta.url);
const { place, markerText } = require('../../core/store-layout.js');

export async function prepare(env, build) {
  const fresh = path.join(env, 'fresh', 'Guide Fresh'), existing = path.join(env, 'existing', 'Guide Existing');
  for (const vault of [fresh, existing]) {
    await mkdir(vault, { recursive: true });
    await writeNotes(vault, { 'Notes/Welcome.md': '# Welcome\n\nA first note.\n' });
    await installBuild(vault, build, PLUGINS, { guide: true });
  }
  await mkdir(path.join(existing, path.dirname(place('marker'))), { recursive: true });
  await writeFile(path.join(existing, place('marker')), markerText());
  return { fresh, existing };
}

const recorded = async vault => { try { return JSON.parse(await readFile(path.join(vault, '.obsidian', 'plugins', 'orbit-personal', 'data.json'), 'utf8')).guide ?? null; } catch { return null; } };
const guideOpen = host => host.eval(() => Boolean(document.querySelector('.modal.orbit-personal-guide')));
const waitGuide = (host, label) => host.waitFor(() => Boolean(document.querySelector('.modal.orbit-personal-guide')), [], { timeout: 30000, label });
const settledRecord = async (vault, value) => { for (let i = 0; i < 40; i++) { if (await recorded(vault) === value) return value; await sleep(250); } return recorded(vault); };
const reload = async host => {
  await host.eval(async () => { await window.app.plugins.disablePlugin('orbit-personal'); return true; });
  await sleep(500);
  await host.eval(async () => { await window.app.plugins.enablePlugin('orbit-personal'); return true; });
  await host.waitFor(() => window.app.plugins.plugins['orbit-personal']?.api?.status?.().state === 'ready', [], { timeout: 60000, label: 'Orbit in Obsidian Personal ready again' });
};

export async function run(env, built, run, results) {
  const shots = path.join(env, 'results', 'shots');
  const hosts = [];
  try {
    const fresh = await launch(device(env, 'fresh', 0, built.fresh), { shots }); hosts.push(fresh);
    const appeared = await waitGuide(fresh, 'the guide on a new vault').then(() => true, error => error.message);
    const facts = await fresh.eval(() => {
      const modal = document.querySelector('.modal.orbit-personal-guide');
      if (!modal) return null;
      const title = document.getElementById(modal.getAttribute('aria-labelledby') || '');
      return { role: modal.getAttribute('role'), modal: modal.getAttribute('aria-modal'), title: title?.textContent || '',
        plugins: [...modal.querySelectorAll('[data-plugin]')].map(item => item.dataset.plugin), steps: [...modal.querySelectorAll('[data-step]')].map(item => item.dataset.step),
        actions: [...modal.querySelectorAll('button[data-action]')].map(item => item.dataset.action), focusInside: modal.contains(document.activeElement) };
    });
    run.check('On a vault where Orbit in Obsidian Personal starts for the first time, the guide opens by itself as a labelled dialog with the six offline core plugins and the first steps', appeared === true && facts?.role === 'dialog' && facts.modal === 'true' && facts.title === '新手指南'
      && facts.plugins.join() === 'orbit-personal,orbit-board,orbit-notify,orbit-split-explorer,orbit-diagrams,orbit-pdf' && facts.steps.join() === 'task,notify,history,agents' && facts.actions.includes('close'), { appeared, facts });
    run.check('Opening it records only that it was shown', await settledRecord(built.fresh, 'shown') === 'shown', await recorded(built.fresh));
    await viewport(fresh, 1200, 860);
    await run.shot(fresh, 'guide-wide-light');
    await theme(fresh, true); await run.shot(fresh, 'guide-wide-dark');
    await viewport(fresh, 560, 860);
    await run.shot(fresh, 'guide-narrow-dark');
    await theme(fresh, false); await run.shot(fresh, 'guide-narrow-light');
    await viewport(fresh, 1200, 860);
    const tree = await axTree(fresh, '.modal.orbit-personal-guide');
    const named = role => tree.filter(item => item.role === role).map(item => item.name);
    run.check('The guide reads as a dialog with two named lists and named buttons', named('dialog').includes('新手指南') && named('list').includes('已安装的插件') && named('list').includes('你的第一步')
      && tree.filter(item => item.role === 'listitem').length === 10 && named('button').includes('关闭指南') && named('button').includes('新建任务') && named('button').includes('打开通知') && tree.filter(item => item.role === 'button').every(item => item.focusable), tree.filter(item => item.role !== 'listitem').map(item => `${item.role}:${item.name}${item.focusable ? ':f' : ''}`).join(' | '));
    run.check('Focus moves into the dialog', facts?.focusInside === true, facts?.focusInside);
    await reload(fresh);
    const afterUnload = await recorded(built.fresh);
    const reopened = await waitGuide(fresh, 'the guide after an unload').then(() => true, error => error.message);
    run.check('Turning the plugin off while the guide is open records nothing, so it opens again at the next start', afterUnload === 'shown' && reopened === true, { afterUnload, reopened });
    await fresh.eval(() => { document.querySelector('.modal.orbit-personal-guide [data-action="close"]').click(); return true; });
    const closedValue = await settledRecord(built.fresh, 'dismissed');
    run.check('Closing it with its button records that the person closed it', closedValue === 'dismissed' && !await guideOpen(fresh), closedValue);
    await reload(fresh);
    await sleep(3000);
    run.check('After that it never opens by itself again', !await guideOpen(fresh), await recorded(built.fresh));
    await fresh.eval(() => window.app.commands.executeCommandById('orbit-personal:open-guide'));
    const byCommand = await waitGuide(fresh, 'the guide from the command').then(() => true, error => error.message);
    const beforeEscape = await fresh.eval(() => { const stale = window.activeWindow !== window ? window.activeWindow?.document?.title || 'another window' : ''; window.activeWindow = window; window.activeDocument = document; return { active: document.activeElement?.className || document.activeElement?.tagName || '', stale }; });
    await fresh.key('Escape', 'Escape', 27);
    await sleep(800);
    const afterEscape = await fresh.eval(() => ({ open: Boolean(document.querySelector('.modal.orbit-personal-guide')), active: document.activeElement?.className || document.activeElement?.tagName || '' }));
    run.note('A hidden host never gets window focus, so Obsidian\'s activeWindow can stay on another window (measured: the Settings window) and its keymap then sends keys there; the scenario makes the main window active, as a person\'s click would, before it presses Escape.');
    run.check('The command opens it again and Escape closes it', byCommand === true && !afterEscape.open && await recorded(built.fresh) === 'dismissed', { byCommand, beforeEscape, afterEscape });
    if (afterEscape.open) await fresh.eval(() => { document.querySelector('.modal.orbit-personal-guide [data-action="close"]')?.click(); return true; });
    await fresh.eval(() => { window.app.setting.open(); window.app.setting.openTabById('orbit-personal'); return true; });
    await fresh.waitFor(() => { const doc = window.app.setting.win?.document || window.app.setting.containerEl?.ownerDocument || document; return [...doc.querySelectorAll('.orbit-personal-settings button')].some(item => item.textContent === '打开指南'); }, [], { timeout: 10000, label: 'the settings button' });
    const settingsFacts = await fresh.eval(() => { const doc = window.app.setting.win?.document || window.app.setting.containerEl?.ownerDocument || document; [...doc.querySelectorAll('.orbit-personal-settings button')].find(item => item.textContent === '打开指南').click(); return { ownWindow: doc !== document }; });
    const bySettings = await waitGuide(fresh, 'the guide from the settings').then(() => true, error => error.message);
    await run.shot(fresh, 'guide-over-settings-light');
    await fresh.eval(() => { document.querySelector('.modal.orbit-personal-guide [data-action="close"]').click(); window.app.setting.close(); return true; });
    run.check('The settings open it from Getting started, in the main window', bySettings === true, { bySettings, settingsFacts });
    await fresh.eval(() => window.app.commands.executeCommandById('orbit-personal:open-guide'));
    await waitGuide(fresh, 'the guide for a step');
    await fresh.eval(() => { document.querySelector('.modal.orbit-personal-guide [data-action="notify"]').click(); return true; });
    const notifyOpen = await fresh.waitFor(() => Boolean(document.querySelector('.orbit-notify-list')) && !document.querySelector('.modal.orbit-personal-guide'), [], { timeout: 15000, label: 'Notify from the guide' }).then(() => true, error => error.message);
    run.check("A step's button closes the guide and opens its place (Notify)", notifyOpen === true, notifyOpen);
    const existing = await launch(device(env, 'existing', 1, built.existing), { shots }); hosts.push(existing);
    await sleep(4000);
    const existingOpen = await guideOpen(existing), existingValue = await settledRecord(built.existing, 'existing');
    run.check('On a vault that held Orbit in Obsidian Personal before (an update), the guide stays closed and that is recorded', !existingOpen && existingValue === 'existing', { existingOpen, existingValue });
    await existing.eval(() => window.app.commands.executeCommandById('orbit-personal:open-guide'));
    const existingCommand = await waitGuide(existing, 'the guide on the updated vault').then(() => true, error => error.message);
    run.check('There the command opens it too', existingCommand === true, existingCommand);
    const errors = hosts.flatMap(host => host.consoleErrors.map(text => `${host.name}: ${text}`)).filter(text => /orbit|guide/i.test(text));
    run.check('No console error of Orbit during the scenario', errors.length === 0, errors.slice(0, 5));
  } finally {
    results.teardown = [];
    for (const host of hosts) results.teardown.push(await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false })));
  }
}
