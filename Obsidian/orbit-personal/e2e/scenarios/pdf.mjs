import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { writeNotes, installBuild, device, launch, viewport, theme, sleep, PLUGINS } from '../harness.mjs';

const A4 = Object.freeze({ width: 210, height: 297 }), LETTER = Object.freeze({ width: 216, height: 279 });
const RADICALS = /[\u2E80-\u2FDF]/g;
const SETTINGS = Object.freeze({ pageSize: 'A4', openAfterExport: false });
const row = (count, cell) => `| ${Array.from({ length: count }, (_, index) => cell(index + 1)).join(' | ')} |`;
const table = count => [row(count, n => `Column${n}`), row(count, () => '---'), row(count, n => `value-number-${n} 说明`)].join('\n');
const paragraphs = (name, count) => Array.from({ length: count }, (_, index) => `Paragraph ${index + 1} of ${name}. ${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(4)}`).join('\n\n');

const LAYOUT = `# 第一章 开始

中文段落：长门见车页，敏捷的狐狸跳过了**高墙**、*斜体*与==高亮文字==，还有 \`inline code\`。See [[Other]], [[Nowhere]] and [the web](https://example.invalid/).

> [!note] 展开的标注
> Text in a callout.

- [ ] open task
- [x] done task
  - nested 列表

## 表格 Tables

| 名称 | 值 |
| --- | ---: |
| 甲 | 1 |

After the table.

\`\`\`js
function hello() { return "世界"; }
\`\`\`

## 公式

Inline $e^{i\\pi}+1=0$ here.

$$
\\int_0^\\infty e^{-x^2}\\,dx=\\frac{\\sqrt{\\pi}}{2}
$$

> A quotation.

LAST-LINE 最后一行。
`;

const NOTES = Object.freeze({
  'Notes/Layout.md': LAYOUT,
  'Notes/Everything.md': `---
tags: [alpha, 测试]
created: 2026-01-05
nested:
  key: value
link: "[[Other]]"
---

# Parts

> [!tip]- 折叠的标注
> FOLDED-TEXT is here.

![[picture.svg|300]]

![[Other]]

A footnote[^1] here, and a link to [[#Parts]].

[^1]: FOOTNOTE-TEXT 脚注。
`,
  'Notes/Other.md': '# Other title\n\nSee [[#Second part]] below.\n\n## Second part\n\nEMBEDDED-TEXT of the second part.\n',
  'Notes/Wide.md': [9, 14, 20].map(table).join('\n\n') + `\n\n> [!info] 标注\n${table(12).split('\n').map(line => `> ${line}`).join('\n')}\n\n$$\n${Array.from({ length: 30 }, (_, n) => `a_{${n}}x^{${n}}`).join('+')}\n$$\n`,
  'Notes/Rows.md': `${table(16)}\n${Array.from({ length: 40 }, (_, line) => row(16, n => 'word '.repeat(1 + (line * n) % 4))).join('\n')}\n\nAFTER-ROWS\n`,
  'Notes/Fonts.md': '目录与广告，飘来，又一口。\n',
  'Notes/Base.md': '![[List.base]]\n\nAFTER-BASE\n',
  'Notes/List.base': 'views:\n  - type: table\n    name: Everything\n    filters:\n      and:\n        - file.folder == "Set"\n    order: [file.name]\n',
  'Notes/Long.md': Array.from({ length: 12 }, (_, index) => `# Section ${index + 1}\n\n${paragraphs(`section ${index + 1}`, 9)}`).join('\n\n'),
  'Set/2 Two.md': '# Two\n\nSECOND-NOTE and [[1 One#Deep]]\n',
  'Set/1 One.md': '# One\n\nFIRST-NOTE\n\n## Deep\n\ntext\n',
  'Set/10 Ten.md': '# Ten\n\nTENTH-NOTE\n',
});
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320"><rect width="640" height="320" fill="#4c8bf5"/><circle cx="320" cy="160" r="110" fill="#ffd54f"/></svg>';

export async function prepare(env, build) {
  const vault = path.join(env, 'pdf', 'PDF Notes'), damaged = path.join(env, 'pdf-damaged', 'PDF Damaged'), exports = path.join(env, 'results', 'pdf');
  await mkdir(exports, { recursive: true });
  await mkdir(path.join(env, 'results', 'shots'), { recursive: true });
  await mkdir(vault, { recursive: true });
  await writeNotes(vault, NOTES);
  await writeFile(path.join(vault, 'Notes', 'picture.svg'), PICTURE);
  await installBuild(vault, build, PLUGINS);
  await writeFile(path.join(vault, '.obsidian', 'plugins', 'orbit-pdf', 'data.json'), JSON.stringify(SETTINGS));
  await mkdir(damaged, { recursive: true });
  await writeNotes(damaged, { 'Page.md': '# Page\n' });
  await installBuild(damaged, build, PLUGINS);
  await writeFile(path.join(damaged, '.obsidian', 'plugins', 'orbit-pdf', 'data.json'), '{"pageSize":"A5","customCss":"h1{');
  return { vault, damaged, exports };
}

const exportNotes = (host, notes, target, options = {}) => host.eval(async (notes, target, options) => {
  try { return await window.app.plugins.plugins['orbit-pdf'].exportFile(notes, target, options); } catch (error) { return { error: error.message }; }
}, notes, target, options);

const read = (host, file) => host.eval(async file => {
  const lib = window.pdfjsLib || (await import('/lib/pdfjs/pdf.min.mjs'), window.pdfjsLib);
  lib.GlobalWorkerOptions.workerSrc ||= '/lib/pdfjs/pdf.worker.min.mjs';
  const pdf = await lib.getDocument({ data: new Uint8Array(await window.require('fs').promises.readFile(file)) }).promise, pages = [], outline = [];
  const walk = items => { for (const item of items || []) { outline.push(item.title); walk(item.items); } };
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number), view = page.getViewport({ scale: 1 }), { items } = await page.getTextContent();
    const links = (await page.getAnnotations()).filter(item => item.subtype === 'Link').map(item => item.unsafeUrl || item.url || (item.dest ? '#' : ''));
    pages.push({ width: Math.round(view.width * 25.4 / 72), height: Math.round(view.height * 25.4 / 72), links, right: Math.max(0, ...items.filter(item => item.str.trim()).map(item => item.transform[4] + item.width)) * 25.4 / 72, text: items.map(item => item.str).join('').replace(/\s+/g, '') });
  }
  walk(await pdf.getOutline());
  return { count: pdf.numPages, pages, outline: outline.map(title => title.replace(/\s+/g, ' ')), text: pages.map(page => page.text).join('') };
}, file);

const picture = (host, file, number, target, scale = 1.4) => host.eval(async (file, number, target, scale) => {
  const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await window.require('fs').promises.readFile(file)) }).promise, page = await pdf.getPage(number), viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: viewport.width, height: viewport.height });
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
  window.require('fs').writeFileSync(target, window.require('buffer').Buffer.from(canvas.toDataURL('image/png').split(',')[1], 'base64'));
}, file, number, target, scale);

const compareWithNote = host => host.eval(async () => {
  const { app } = window, plugin = app.plugins.plugins['orbit-pdf'], file = app.vault.getAbstractFileByPath('Notes/Layout.md'), leaf = app.workspace.getLeaf(false);
  await leaf.openFile(file, { state: { mode: 'preview' } });
  await new Promise(resolve => setTimeout(resolve, 2500));
  const note = leaf.view.containerEl.querySelector('.markdown-reading-view .markdown-preview-sizer');
  const options = { ...plugin.settings, theme: 'app', cjkFont: '', expandCallouts: false }, job = new plugin.internals.PrintDocument(plugin, [file], file.basename);
  try {
    await job.build(options);
    await job.apply(options);
    job.root.style.setProperty('width', `${note.getBoundingClientRect().width}px`, 'important');
    const print = job.root.querySelector('.markdown-preview-sizer'), blocks = box => [...box.children].filter(node => /(^|\s)el-/.test(node.className));
    const top = (box, node) => node.getBoundingClientRect().top - box.getBoundingClientRect().top;
    const looks = (win, node) => { const style = win.getComputedStyle(node.firstElementChild || node); return ['color', 'fontSize', 'fontWeight', 'lineHeight', 'backgroundColor'].map(name => style[name]).join('; '); };
    const shown = blocks(note), printed = blocks(print);
    return { shown: shown.length, printed: printed.length, differences: shown.flatMap((node, index) => {
      const other = printed[index], away = other ? top(note, node) - top(print, other) : NaN;
      return other && Math.abs(away) <= 1.5 && looks(window, node) === looks(job.win, other) ? [] : [`${node.className}: ${Math.round(away * 10) / 10} px, ${looks(window, node)} / ${other && looks(job.win, other)}`];
    }) };
  } finally { job.destroy(); }
});

const answerDialogs = (host, answer) => host.eval(answer => window.require('@electron/remote').require('vm').runInThisContext(`(() => {
  const { dialog } = process.mainModule.require('electron'), answer = ${JSON.stringify(answer)};
  globalThis.__pdfAsked = [];
  dialog.showSaveDialog = async (over, options) => { __pdfAsked.push(options?.defaultPath || ''); return answer.file ? { canceled: false, filePath: answer.file } : { canceled: true }; };
  dialog.showOpenDialog = async () => { __pdfAsked.push('folder'); return { canceled: false, filePaths: [answer.folder] }; };
  return true;
})()`), answer);
const asked = host => host.eval(() => window.require('@electron/remote').require('vm').runInThisContext('globalThis.__pdfAsked.length'));

const openDialog = async (host, open = () => window.app.commands.executeCommandById('workspace:export-pdf')) => {
  await host.eval(open);
  await host.waitFor(() => Boolean(document.querySelector('.orbit-pdf-dialog .pg canvas')) && !document.querySelector('.orbit-pdf-dialog').classList.contains('is-updating'), [], { timeout: 30000, interval: 100, label: 'the preview' });
};
const dialogFacts = host => host.eval(() => {
  const root = document.querySelector('.orbit-pdf-dialog');
  if (!root) return null;
  const left = node => Math.round(node.getBoundingClientRect().left), slider = root.querySelector('input[type="range"]');
  return { title: root.querySelector('h2').textContent, titleLeft: left(root.querySelector('h2')), paneLeft: left(root.querySelector('.pn')), bar: root.querySelector('.mt').textContent, fill: slider.style.getPropertyValue('--slider-fill-ratio'),
    pages: root.querySelectorAll('.pg').length, error: root.querySelector('.st').hidden ? '' : root.querySelector('.st').textContent, range: root.querySelector('.rt2').textContent };
});
const choose = (host, option, value = option) => host.eval((option, value) => {
  const select = [...document.querySelectorAll('.orbit-pdf-dialog select')].find(node => [...node.options].some(item => item.value === option));
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}, option, value);
const press = (host, text) => host.eval(text => { const button = [...document.querySelectorAll('.orbit-pdf-dialog button')].find(node => node.textContent.trim() === text); button?.click(); return Boolean(button); }, text);
const closed = host => host.waitFor(() => !document.querySelector('.orbit-pdf-dialog'), [], { timeout: 30000, interval: 100, label: 'the dialog to close' }).then(() => true, error => error.message);
const remains = host => host.eval(() => ({ windows: window.require('@electron/remote').BrowserWindow.getAllWindows().length,
  folders: window.require('fs').readdirSync(window.require('os').tmpdir()).filter(name => name.startsWith('orbit-pdf-')).length }));

export async function run(env, built, run, results) {
  const shots = path.join(env, 'results', 'shots'), hosts = [], at = name => path.join(built.exports, name);
  try {
    const host = await launch(device(env, 'pdf', 0, built.vault), { shots }); hosts.push(host);
    await viewport(host, 1360, 960);
    const start = await remains(host);
    run.note(`Obsidian ${await host.eval(() => window.require('electron').ipcRenderer.sendSync('version'))}, Electron ${await host.eval(() => window.process.versions.electron)}`);

    await exportNotes(host, 'Notes/Layout.md', at('layout.pdf'));
    const layout = await read(host, at('layout.pdf'));
    run.check('A note becomes a PDF on the chosen paper with its headings as bookmarks', layout.pages.every(page => page.width === A4.width && page.height === A4.height) && layout.outline.join('|') === 'Layout|第一章 开始|表格 Tables|公式', { pages: layout.count, outline: layout.outline });
    run.check('Chinese text in the file is the text of the note, without a radical in the place of a character', layout.text.includes('长门见车页') && layout.text.includes('高亮文字') && layout.text.includes('最后一行') && !RADICALS.test(layout.text), (layout.text.match(RADICALS) || []).join(''));
    run.check('Links to notes open in Obsidian, web links stay, and a link to a note that does not exist is text', layout.pages[0].links.some(link => link.startsWith('obsidian://open') && link.includes('Other')) && layout.pages[0].links.includes('https://example.invalid/') && !layout.pages[0].links.some(link => link.includes('Nowhere')), layout.pages[0].links);
    await picture(host, at('layout.pdf'), 1, path.join(shots, 'pdf-layout.png'));
    await exportNotes(host, 'Notes/Everything.md', at('everything.pdf'), { showProperties: true });
    const everything = await read(host, at('everything.pdf'));
    run.check('Folded callouts, embedded notes, footnotes and nested properties are in the PDF', ['FOLDED-TEXT', 'EMBEDDED-TEXT', 'FOOTNOTE-TEXT', '{"key":"value"}'].every(text => everything.text.includes(text)) && !everything.text.includes('[['), everything.text.slice(0, 300));
    run.check('Links to headings and footnotes jump inside the file, from an embedded note too', everything.pages.flatMap(page => page.links).filter(link => link === '#').length === 4, everything.pages.flatMap(page => page.links));
    await picture(host, at('everything.pdf'), 1, path.join(shots, 'pdf-everything.png'));
    for (const [name, options] of [['wide', {}], ['wide-a5', { pageSize: 'A5' }], ['wide-landscape', { landscape: true, scale: 80 }]]) {
      await exportNotes(host, 'Notes/Wide.md', at(`${name}.pdf`), options);
      const wide = await read(host, at(`${name}.pdf`)), limit = wide.pages[0].width - 18;
      run.check(`Wide tables and formulas end inside the margin (${name})`, wide.text.includes('Column20') && wide.pages.every(page => page.right <= limit), { right: wide.pages.map(page => Math.round(page.right * 10) / 10), limit });
    }
    await picture(host, at('wide.pdf'), 1, path.join(shots, 'pdf-wide.png'));
    await exportNotes(host, 'Notes/Rows.md', at('rows.pdf'), { pageSize: 'Single' });
    const rows = await read(host, at('rows.pdf'));
    run.check('One long page is one page with a wide table of many rows too', rows.count === 1 && rows.text.includes('AFTER-ROWS'), { pages: rows.count, height: rows.pages[0].height });
    for (const font of ['Songti SC', 'Heiti SC']) {
      await exportNotes(host, 'Notes/Fonts.md', at('font.pdf'), { fontFamily: `"${font}"` });
      const { text } = await read(host, at('font.pdf'));
      run.check(`Text set in ${font} is in the file as it was written`, text.includes('目录与广告，飘来，又一口。'), text);
    }
    await exportNotes(host, 'Notes/Base.md', at('base.pdf'));
    const base = await read(host, at('base.pdf'));
    run.check('An embedded Base is printed with its rows and without its buttons', ['Everything', '10Ten', 'AFTER-BASE'].every(text => base.text.includes(text)) && !/Sort|Filter|Search/.test(base.text), base.text);
    const compared = await compareWithNote(host);
    run.check('Every block stands where the note view has it, with the same type and colors', compared.shown === compared.printed && compared.shown > 10 && compared.differences.length === 0, compared);

    await exportNotes(host, 'Notes/Long.md', at('long.pdf'));
    await exportNotes(host, 'Notes/Long.md', at('range.pdf'), { pageRange: '2-3, 5' });
    await exportNotes(host, 'Notes/Long.md', at('open.pdf'), { pageRange: '4-' });
    const long = await read(host, at('long.pdf')), range = await read(host, at('range.pdf')), open = await read(host, at('open.pdf'));
    run.check('A page range exports these pages and no others', range.count === 3 && [2, 3, 5].every((page, index) => range.pages[index].text === long.pages[page - 1].text) && open.count === long.count - 3, { long: long.count, range: range.count, open: open.count });
    const before = await readFile(at('range.pdf')), missing = await exportNotes(host, 'Notes/Long.md', at('range.pdf'), { pageRange: '900-901' });
    run.check('A range outside the document is an error and leaves the earlier file alone', Boolean(missing.error) && before.equals(await readFile(at('range.pdf'))), missing);
    await exportNotes(host, ['Set/1 One.md', 'Set/2 Two.md', 'Set/10 Ten.md'], at('set.pdf'), { pageSize: 'A5' });
    const set = await read(host, at('set.pdf'));
    run.check('Several notes become one PDF, each on a new page, in their order', set.count === 3 && ['FIRST-NOTE', 'SECOND-NOTE', 'TENTH-NOTE'].every((text, index) => set.pages[index].text.includes(text)) && set.pages[1].links.includes('#'), { count: set.count, outline: set.outline });
    const both = await Promise.all([exportNotes(host, 'Notes/Long.md', at('at-once-1.pdf')), exportNotes(host, 'Notes/Layout.md', at('at-once-2.pdf'), { theme: 'dark' })]);
    run.check('Two exports at once do not disturb each other', (await read(host, at('at-once-1.pdf'))).text === long.text && (await read(host, at('at-once-2.pdf'))).text.includes('LAST-LINE'), both);

    await openDialog(host);
    const facts = await dialogFacts(host);
    run.check("Obsidian's own Export to PDF opens the dialog with the finished preview", facts.title === '导出为 PDF' && facts.pages === layout.count && !facts.error && facts.bar.includes('210 × 297 mm'), facts);
    run.check('The title stands above the preview and the scale is filled to its thumb', facts.titleLeft === facts.paneLeft && Math.abs(Number(facts.fill) - 70 / 170) < 0.001, facts);
    await run.shot(host, 'pdf-dialog-light');
    await theme(host, true); await run.shot(host, 'pdf-dialog-dark');
    await viewport(host, 640, 900); await run.shot(host, 'pdf-dialog-narrow-dark');
    const widths = await host.eval(() => ['.pn', '.sd'].map(part => Math.round(document.querySelector(`.orbit-pdf-dialog ${part}`).getBoundingClientRect().width)));
    run.check('In a narrow window the options are as wide as the preview above them', widths[0] === widths[1], widths);
    await theme(host, false); await viewport(host, 1360, 960);
    await answerDialogs(host, {});
    await press(host, '导出');
    await host.waitFor(() => !document.querySelector('.orbit-pdf-dialog .is-loading'), [], { interval: 50, label: 'the cancelled export' });
    run.check('A cancelled save dialog leaves the dialog ready', await asked(host) === 1 && Boolean(await dialogFacts(host)), await dialogFacts(host));
    await answerDialogs(host, { file: at('from-dialog.pdf') });
    await choose(host, 'Letter');
    await press(host, '导出');
    const sent = await closed(host), fromDialog = await read(host, at('from-dialog.pdf'));
    run.check('The export has the paper chosen a moment before', sent === true && await asked(host) === 1 && fromDialog.pages[0].width === LETTER.width && fromDialog.pages[0].height === LETTER.height, { sent, page: fromDialog.pages[0] && [fromDialog.pages[0].width, fromDialog.pages[0].height] });
    const remembered = JSON.parse(await readFile(path.join(built.vault, '.obsidian', 'plugins', 'orbit-pdf', 'data.json'), 'utf8'));
    run.check('The options and the folder are remembered', remembered.pageSize === 'Letter' && remembered.lastDir === built.exports, { pageSize: remembered.pageSize, lastDir: remembered.lastDir });

    const folder = at('each'); await mkdir(folder); await writeFile(path.join(folder, '1 one.pdf'), 'my notes');
    await openDialog(host, () => { const { app } = window; app.plugins.plugins['orbit-pdf'].openDialog(app.plugins.plugins['orbit-pdf'].notesIn(app.vault.getAbstractFileByPath('Set')), 'Set'); });
    await press(host, '每篇笔记一个 PDF');
    const noRange = await host.eval(() => document.querySelector('.orbit-pdf-dialog .rng').hidden);
    await answerDialogs(host, { folder });
    await press(host, '导出');
    const each = await closed(host), names = (await readdir(folder)).sort();
    run.check('One PDF for each note keeps a file of the same name and has no page range', each === true && noRange && names.join('|') === '1 One 2.pdf|1 one.pdf|10 Ten.pdf|2 Two.pdf' && await readFile(path.join(folder, '1 one.pdf'), 'utf8') === 'my notes', { each, noRange, names });

    for (const delay of [0, 60, 150, 250, 350]) {
      await host.eval(async delay => { const { app } = window, plugin = app.plugins.plugins['orbit-pdf']; plugin.openDialog([app.vault.getAbstractFileByPath('Notes/Long.md')]); await new Promise(resolve => setTimeout(resolve, delay)); for (const dialog of [...plugin.dialogs]) dialog.close(); }, delay);
    }
    await sleep(1500);
    const left = await remains(host);
    run.check('Closing the dialog while its preview is made leaves no window and no temporary file', left.windows === start.windows && left.folders === 0, { start, left });
    await openDialog(host);
    await host.eval(async () => { await window.app.plugins.disablePlugin('orbit-pdf'); return true; });
    await sleep(800);
    const off = await remains(host), own = await host.eval(async () => { window.app.commands.executeCommandById('workspace:export-pdf'); await new Promise(resolve => setTimeout(resolve, 300)); const modal = document.querySelector('.modal-container .modal'); const seen = modal ? !modal.classList.contains('orbit-pdf-dialog') : null; modal?.parentElement.querySelector('.modal-bg')?.click(); return seen; });
    run.check("Turning the plugin off closes its dialog and brings Obsidian's own export back", off.windows === start.windows && off.folders === 0 && own === true, { off, own });
    await host.eval(async () => { await window.app.plugins.enablePlugin('orbit-pdf'); return true; });

    const damaged = await launch(device(env, 'pdf-damaged', 1, built.damaged), { shots }); hosts.push(damaged);
    const dataFile = path.join(built.damaged, '.obsidian', 'plugins', 'orbit-pdf', 'data.json');
    const small = await exportNotes(damaged, 'Page.md', at('damaged.pdf'));
    await damaged.eval(async folder => { await window.app.plugins.plugins['orbit-pdf'].rememberSettings({ ...window.app.plugins.plugins['orbit-pdf'].settings, pageSize: 'A3' }, folder); return true; }, built.exports);
    const kept = (await readdir(path.dirname(dataFile))).filter(name => name.startsWith('data.unreadable-'));
    run.check('A settings file that cannot be read stops nothing, is copied and is not replaced after an export', Boolean(small.size) && await readFile(dataFile, 'utf8') === '{"pageSize":"A5","customCss":"h1{' && kept.length === 1, { small, kept });
    const errors = hosts.flatMap(item => item.consoleErrors.map(text => `${item.name}: ${text}`)).filter(text => /orbit/i.test(text) && !/^pdf-damaged: (failed to read JSON|.*settings\.unreadable)/.test(text));
    run.check('No console error of Orbit during the scenario', errors.length === 0, errors.slice(0, 5));
    run.check('Nothing was written into the vault', !existsSync(path.join(built.vault, 'Notes', 'layout.pdf')) && (await readdir(built.vault)).filter(name => !['.obsidian', 'Notes', 'Set', 'Orbit'].includes(name)).length === 0, await readdir(built.vault));
  } finally {
    results.teardown = [];
    for (const host of hosts) results.teardown.push(await host.quit().catch(error => ({ name: host.name, error: error.message, gone: false })));
  }
}
