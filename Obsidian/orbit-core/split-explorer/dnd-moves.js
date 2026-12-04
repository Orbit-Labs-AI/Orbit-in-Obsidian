'use strict';

const { BULK_CONCURRENCY, HOVER_OPEN_MS, HUMAN, PENDING_TIMEOUT, YIELD_MS, cancelTimeout, runBounded, scheduleTimeout } = require('./constants');
const { localDate, nowMs, sameLines, sameValue } = require('./settings-core');
const { getT } = require('./strings-core');
const { isLiteralLineFor, joinText, kindRulesFor, linesForMove, parseRules, renameInRuleText, renameInRules, ruleLinesOf, ruleSection, splitText, vaultRulesForMove } = require('./rules');
const { parentOf } = require('./hidden');
const { inside, planDrop, relinkMoved, traceOps } = require('./disk-move');
const { compatibleProperty, formatList, renamedPath } = require('./history');
const { describe, isNote, isRoot, kindOf, placeProperty, propertyEntry, setKindTag, toSection } = require('./classifier');
const { moveVaultItem, removeEmptyFolderOnDisk } = require('./obsidian-hooks');

module.exports = ({ Notice, TFile, TFolder }) => {
  class StalePreviewError extends Error {
    constructor(p) { super(`The section property of ${p} changed after the preview.`); this.name = 'StalePreviewError'; }
  }

  const isItem = (i) => (i instanceof TFile || i instanceof TFolder) && !isRoot(i);
  const itemsOf = (d) => (d?.type === 'file' || d?.type === 'folder' ? (d.file ? [d.file] : []) : d?.type === 'files' ? d.files ?? [] : []);
  const targetEl = (t) => (!t ? null : typeof t.closest === 'function' ? t : typeof t.parentElement?.closest === 'function' ? t.parentElement
    : typeof Element !== 'undefined' ? (t instanceof Element ? t : t.parentElement instanceof Element ? t.parentElement : null) : null);
  const handlesDrops = (p, v) => p.splitActive && Boolean(p.viewSection(v) || (p.isUnified() && p.paneOf(v) === 'upper'));
  const isArchiveDrop = (p, items, tgt) => { const a = p.archivePath(); return Boolean(a) && inside(tgt, a) && items.some((i) => !inside(i.path, a)); };
  const stopHover = (p) => { if (p.hover) cancelTimeout(p.hover.timer); p.hover = null; };
  const walkNotes = (item, fn) => { if (item instanceof TFolder) item.children.forEach((c) => walkNotes(c, fn)); else if (isNote(item)) fn(item); };

  function hoverOpen(p, item) {
    if (p.hover?.item === item) return;
    stopHover(p);
    if (!item) return;
    const timer = scheduleTimeout(() => { if (p.hover?.item === item) { p.hover = null; if (item.collapsed) item.setCollapsed(false, true); } }, HOVER_OPEN_MS);
    p.hover = { item, timer };
  }

  function dropPlace(p, v, node) {
    const list = v.navFileContainerEl, items = v.fileItems && typeof v.fileItems === 'object' ? v.fileItems : {};
    let row = null;
    for (let el = node instanceof Element ? node : node?.parentElement; el && el !== list; el = el.parentElement) {
      if (!row && el.classList?.contains('nav-file')) row = el;
      if (!el.classList?.contains('nav-folder') || !el.classList.contains('tree-item')) continue;
      const path = el.querySelector(':scope > .nav-folder-title')?.dataset?.path, it = path === undefined ? null : items[path];
      if (it?.file instanceof TFolder && it.el === el) return { folder: it.file, el, area: false };
    }
    const fp = row?.querySelector(':scope > .nav-file-title')?.dataset?.path, file = fp === undefined ? null : items[fp]?.file;
    if (file?.parent) return { folder: file.parent, el: list, area: false };
    return { folder: p.viewSection(v) ? p.targetFolder(p.paneOf(v)) : p.app.vault.getRoot(), el: list, area: true };
  }

  function dropDecision(p, v, node, ev) {
    const t = getT(), items = itemsOf(p.app.dragManager?.draggable).filter(isItem), place = dropPlace(p, v, node);
    if (!items.length) {
      const files = Array.from(ev?.dataTransfer?.types ?? []).includes('Files');
      if (!files || !place.area || p.app.dragManager?.draggable || (place.folder && !isRoot(place.folder))) return null;
      return p.viewSection(v) ? { refuse: t.dropOnFolder } : p.mayChange('create', null, '') ? { refuse: p.topText(), top: true } : null;
    }
    const s = p.viewSection(v), from = p.dragSection && p.dragSection !== 'all' ? p.dragSection : null;
    const cross = Boolean(s) && (from ? from !== s : items.some((i) => p.classifier.sectionOf(i) !== s));
    if (cross && !p.mayWriteRules() && items.some((i) => !isNote(i) && p.classifier.sectionOf(i) !== s && (!place.folder || p.classifier.sectionOf(place.folder) !== s))) return { refuse: p.protectedText(), top: true, reason: 'protected' };
    if (!place.folder) return cross ? { items, section: s, sectionOnly: true, action: t.moveTo[s], hoverEl: place.el } : { refuse: t.dropOnFolder };
    const folder = place.folder, target = isRoot(folder) ? '' : folder.path;
    if (items.some((i) => i instanceof TFolder && inside(target, i.path) && !(cross && target.toLowerCase() === i.path.toLowerCase()))) return { refuse: t.dropSelf };
    const archive = isArchiveDrop(p, items, target), moves = items.filter((i) => archive || parentOf(i.path).toLowerCase() !== target.toLowerCase());
    if (!cross && !moves.length) return { refuse: t.dropHere };
    const ref = p.moveRefusal(moves, target, archive, { quiet: ev?.type !== 'drop' });
    if (ref) return { refuse: p.refusalText(ref), top: true, reason: ref };
    const item = target ? v.fileItems?.[target] : null;
    return { items, target, section: s ?? null, cross, archive, action: archive ? t.archiveMenu : t.dropInto(target ? folder.name : t.moveRootName), hoverEl: place.el, open: !place.area && item?.collapsed && typeof item.setCollapsed === 'function' ? item : null };
  }

  function moveByRule(p, item, section, rules = { vault: false, device: false }) {
    const par = p.classifier.fallbackSection(item);
    let dev;
    if (p.settings.moves === 'vault') { const nx = vaultRulesForMove(p.vaultText, p.settings.rules, describe(item), section, par); if (nx.text !== p.vaultText) { p.vaultText = nx.text; rules.vault = true; } dev = nx.device; }
    else dev = linesForMove(p.settings.rules, describe(item), section, par, ruleLinesOf(p.vaultText));
    if (!sameLines(dev, p.settings.rules)) { p.settings.rules = dev; rules.device = true; }
    return rules;
  }

  function moveNote(p, file, section, change = null) {
    const exp = p.classifier.inheritedSection(file) === section ? null : section;
    if (!p.classifier.pending.has(file) && p.classifier.propertySection(file) === exp) return Promise.resolve();
    const bef = p.currentProperty(file);
    return p.writeProperty(file, exp ? { key: bef?.key ?? p.settings.property, value: exp } : null, { section, change });
  }

  async function moveOnDisk(p, { from, to, folder }, { archive = false } = {}) {
    if (p.unloading) throw new Error('Plugin is unloading.');
    const item = p.vaultItem(from);
    if (!item || (item instanceof TFolder) !== folder) throw new Error(`${from} is no longer there.`);
    if (p.kindAt(to) || await p.app.vault.adapter.exists(to)) throw new Error(`${to} is taken.`);
    if (p.kindAt(parentOf(to)) !== 'folder') throw new Error(`${parentOf(to)} is missing.`);
    const arch = p.archivePath(), preserveLinks = !(archive || Boolean(arch && inside(to, arch) && !inside(from, arch))), own = { from, to };
    (p.ownMoves ??= new Set()).add(own);
    try {
      await moveVaultItem(p.app, item, to, { preserveLinks });
      if (item.path !== to) {
        await new Promise((resolve, reject) => {
          let done = false, ref = null, timer = null, poll = null;
          const fin = (err) => { if (done) return; done = true; if (ref) p.app.vault.offref?.(ref); cancelTimeout(timer); cancelTimeout(poll); if (err) reject(err); else resolve(); };
          timer = scheduleTimeout(() => fin(new Error(`${to} did not appear.`)), 10e3);
          if (typeof p.app.vault.on === 'function') ref = p.app.vault.on('rename', (f) => { if (f === item && item.path === to) fin(); });
          const chk = () => (p.unloading ? fin(new Error('Plugin is unloading.')) : item.path === to ? fin() : (poll = scheduleTimeout(chk, ref ? 250 : 50)));
          chk();
        });
      }
    } finally { p.ownMoves.delete(own); }
  }

  function followAndPrune(p, paths = []) {
    const rules = { vault: false, device: false };
    for (const op of paths) {
      const from = op.kind === 'path' ? op.from : op.kind === 'rmdir' ? op.path : null, to = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null;
      if (!from || !to) continue;
      const ls = renameInRules(p.settings.rules, from, to); if (ls) { p.settings.rules = ls; rules.device = true; }
      const tx = p.vaultText === null ? null : renameInRuleText(p.vaultText, from, to); if (tx !== null) { p.vaultText = tx; rules.vault = true; }
    }
    if (rules.vault || rules.device) p.classifier.setRules(p.allRules());
    return rules;
  }

  function pruneLines(p, paths = [], rules = { vault: false, device: false }) {
    for (const op of paths) {
      const path = op.kind === 'path' ? op.to : op.kind === 'rmdir' ? op.into : null, item = path && p.vaultItem(path);
      if (!item) continue;
      const own = describe(item), fb = p.classifier.fallbackSection(item), sec = (ls) => ruleSection(parseRules(ls), own) ?? fb;
      const v = splitText(p.vaultText), d = [...p.settings.rules], all = [...v, ...d], named = (l) => isLiteralLineFor(l, path);
      if (!all.some(named) || sec(all.filter((l) => !named(l))) !== sec(all)) continue;
      if (v.some(named)) { p.vaultText = joinText(v.filter((l) => !named(l)), p.vaultText); rules.vault = true; }
      if (d.some(named)) { p.settings.rules = d.filter((l) => !named(l)); rules.device = true; }
      p.classifier.setRules(p.allRules());
    }
    return rules;
  }

  async function runDrop(p, items, target, { section = null, archive = false, notify = false }) {
    const t = getT(), files = items.filter(isItem);
    if (!files.length) return null;
    if (archive) {
      let mode = 'native';
      try { const svc = p.app.plugins?.plugins?.['orbit-identity']?.referencesService?.(); if (typeof svc?.intercept === 'function') mode = (await svc.intercept('archive', files)) || 'native'; } catch {}
      if (mode !== 'native') return null;
    }
    await Promise.all(p.writes.values());
    const plan = planDrop(files.map(describe), target, {
      archive: archive ? p.archivePath() : null, kind: (x) => p.kindAt(x),
      realPath: (x) => p.app.vault.getAbstractFileByPathInsensitive?.(x)?.path ?? null,
      children: (x) => { const f = p.vaultItem(x); return f instanceof TFolder ? f.children.filter((c) => c instanceof TFile || c instanceof TFolder).map(describe) : []; },
      date: localDate(), label: t.archiveSuffix,
    });
    const change = p.beginChange(); change.pathsFirst = true;
    const { kept } = await p.applyOps(plan.ops, change, { archive: Boolean(archive) });
    await p.relinkMoves(change.paths);
    const locked = !p.mayWriteRules(), rules = locked ? { vault: false, device: false } : followAndPrune(p, change.paths);
    const placed = plan.placed.map((i) => ({ ...i, file: p.vaultItem(i.to) })).filter((i) => i.file && (i.to === i.path || change.paths.some((o) => o.kind === 'path' && o.to === i.to)));
    if (!rules.vault && !rules.device) p.classifier.forgetMany(placed.map((x) => x.file));
    if (!locked) pruneLines(p, change.paths, rules);
    const noteMoves = [], notes = new Set();
    if (section) for (const { file } of placed) if (p.classifier.sectionOf(file) !== section) { if (isNote(file)) noteMoves.push({ file, section }); else if (!locked) moveByRule(p, file, section, rules); }
    for (const { file } of placed) if (isNote(file)) notes.add(file); else if (file instanceof TFolder && change.paths.some((o) => o.kind === 'path' && o.to === file.path)) walkNotes(file, (n) => notes.add(n));
    for (const f of notes) {
      if (p.writes.has(f) || p.classifier.pending.has(f)) continue;
      const own = p.classifier.propertySection(f);
      if (own && p.classifier.inheritedSection(f) === own && !noteMoves.some((m) => m.file === f)) noteMoves.push({ file: f, section: own });
    }
    const placedFiles = placed.map((x) => x.file), hadRules = rules.vault || rules.device;
    p.saveRuleChanges(change, rules, placedFiles);
    if (!hadRules && placedFiles.length) p.relist(placedFiles, { subtree: true });
    await runBounded(noteMoves, BULK_CONCURRENCY, ({ file, section: s }) => moveNote(p, file, s, change));
    if (!hadRules && noteMoves.length) p.relist(noteMoves.map((m) => m.file));
    const rec = await p.endChange(change, { type: 'drop', target, ...(archive ? { archive: true } : {}), ...(section ? { section } : {}), items: placed.map(({ path: pa, to, file }) => ({ path: pa, to, kind: kindOf(file) })) });
    if (plan.skipped.length) new Notice(t.notMoved(formatList(plan.skipped.map((i) => i.path), 5)), 8e3);
    if (kept.length) new Notice(t.keptFolders(formatList(kept, 5)), 8e3);
    const moved = change.paths.filter((o) => o.kind === 'path' || (archive && o.kind === 'rmdir')).length;
    if (notify && moved) p.noticeUndo(archive ? t.archivedDone(moved) : t.dropped(moved, target || t.vaultRoot), rec);
    return rec;
  }

  function moveTarget(p, items, target, archive) {
    const ref = p.moveRefusal(items, target, archive);
    if (ref) { p.noticeRefusal(ref); return null; }
    if (!archive && items.some((i) => i instanceof TFolder && inside(target, i.path))) { new Notice(getT().dropSelf); return null; }
    return p.dropItems(items, target, { section: archive && p.splitActive ? p.sectionOfPath(p.archivePath()) : null, archive, notify: true });
  }

  return {
    dropTarget(el, handle) {
      const run = (d, over) => { const is = itemsOf(d); if (!is.length) return null; const action = handle(is, over); return action ? { action, dropEffect: 'move', hoverEl: el, hoverClass: 'is-drop-target' } : null; };
      const mgr = this.app.dragManager;
      if (typeof mgr?.handleDrop === 'function') { mgr.handleDrop(el, (_e, d, over) => run(d, over), false); return; }
      el.addEventListener('dragover', (e) => { if (!run(mgr?.draggable, true)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; el.addClass('is-drop-target'); });
      el.addEventListener('dragleave', () => el.removeClass('is-drop-target'));
      el.addEventListener('drop', (e) => { el.removeClass('is-drop-target'); if (run(mgr?.draggable, false)) e.preventDefault(); });
    },

    watchDrops(v) {
      const el = this.containerOf(v), st = this.viewHookState(v);
      if (!el || st.drops === el) return;
      st.drops = el;
      const choose = (e) => {
        const list = v.navFileContainerEl, tg = targetEl(e.target);
        if (!tg || !list?.contains(tg)) return;
        const row = tg.closest('.nav-folder-title[data-path], .nav-file-title[data-path]');
        if (row && list.contains(row)) this.setTarget(v, this.vaultItem(row.dataset.path));
        else if (e.type === 'contextmenu' && tg === list && this.viewSection(v)) delete this.targets[this.paneOf(v)];
      };
      const over = (e) => {
        if (!handlesDrops(this, v) || !(e.target instanceof Node) || !v.navFileContainerEl?.contains(e.target)) return;
        const out = dropDecision(this, v, e.target, e);
        if (!out) return;
        e.preventDefault();
        const mgr = this.app.dragManager;
        if (e.dataTransfer) e.dataTransfer.dropEffect = out.refuse ? 'none' : 'move';
        mgr?.setAction?.(out.refuse ?? out.action);
        mgr?.updateHover?.(out.refuse ? null : out.hoverEl, out.refuse ? '' : 'is-being-dragged-over');
        hoverOpen(this, out.refuse ? null : out.open);
      };
      for (const [ev, fn, cap] of [
        ['dragstart', () => { this.dragSection = handlesDrops(this, v) ? this.viewSection(v) ?? 'all' : null; }],
        ['click', choose, true],
        ['contextmenu', (e) => { choose(e); if (this.splitActive) { cancelTimeout(this.contextTimer); this.contextView = v; this.contextTimer = scheduleTimeout(() => { if (this.contextView === v) this.contextView = null; }, 0); } }, true],
        ['contextmenu', (e) => { if (!this.viewSection(v) || e.defaultPrevented) return; const tg = targetEl(e.target); if (tg && !tg.closest?.('[data-action="new"], .split-explorer-switch, .nav-folder-title, .nav-file-title, .tree-item-self, .split-explorer-review-row, input, textarea, [contenteditable]')) { e.preventDefault(); e.stopPropagation(); this.moreMenu(v, e); } }, false],
        ['pointerover', (e) => { const row = targetEl(e.target)?.closest('.nav-folder-title[data-path]') ?? null; if (row && v.navFileContainerEl?.contains(row)) this.suite?.paintRowMeta?.(row); }, true],
        ['dragover', over, true], ['dragenter', over, true],
        ['dragleave', (e) => { if (!(e.relatedTarget instanceof Node) || !v.navFileContainerEl?.contains(e.relatedTarget)) stopHover(this); }, true],
        ['drop', (e) => {
          const t = getT();
          if (!handlesDrops(this, v) || !(e.target instanceof Node) || !v.navFileContainerEl?.contains(e.target)) return;
          const out = dropDecision(this, v, e.target, e);
          if (!out) return;
          e.preventDefault(); e.stopPropagation(); this.endDrag();
          if (out.refuse) { if (out.top) this.noticeRefusal(out.reason); return; }
          if (out.sectionOnly) {
            this.moveItems(out.items, out.section).then((en) => { if (en) this.noticeUndo(t.sectionOnly(out.items.length, t.section[out.section]), en); })
              .catch((err) => { this.fail('drop.section', 'could not change the section', err); new Notice(t.sectionFailed); });
            return;
          }
          this.dropItems(out.items, out.target, { section: out.section, archive: out.archive, notify: out.cross || out.archive });
        }, true],
      ]) this.listenOn(v, el, ev, fn, cap);
    },

    endDrag() { this.dragSection = null; stopHover(this); },
    archivePath() { return this.settings.archive || null; },
    kindAt(p) { if (p === '') return 'folder'; const v = this.app.vault, i = typeof v.getAbstractFileByPathInsensitive === 'function' ? v.getAbstractFileByPathInsensitive(p) : v.getAbstractFileByPath(p); return i instanceof TFolder ? 'folder' : i instanceof TFile ? 'file' : null; },

    dropOnFolderIcon(items, p, over) {
      const f = this.vaultItem(p);
      if (!(f instanceof TFolder) || !this.splitActive || this.isUnified()) return null;
      items = items.filter(isItem);
      if (!items.length || items.some((i) => i instanceof TFolder && inside(p, i.path))) return null;
      const archive = isArchiveDrop(this, items, p), moves = items.filter((i) => archive || parentOf(i.path).toLowerCase() !== p.toLowerCase());
      const s = archive ? this.sectionOfPath(p) : HUMAN, from = this.dragSection && this.dragSection !== 'all' ? this.dragSection : null;
      const cross = !archive && (from ? from !== s : items.some((i) => this.classifier.sectionOf(i) !== s));
      if (!moves.length && !cross) return null;
      const ref = this.moveRefusal(moves, p, archive, { quiet: over });
      if (ref) { if (!over) this.noticeRefusal(ref); return null; }
      if (!over) { this.endDrag(); this.dropItems(items, p, { section: s, archive, notify: cross || archive }); }
      return archive ? getT().archiveMenu : getT().dropInto(f.name);
    },

    async moveToFolder(items, f) { const tgt = isRoot(f) ? '' : f.path; return moveTarget(this, items, tgt, isArchiveDrop(this, items, tgt)); },
    archiveItems(items) { const a = this.archivePath(); return a ? moveTarget(this, items, a, true) : null; },
    dropItems(items, target, opts = {}) { return this.exclusive(() => this.timed('drop', () => runDrop(this, items, target, opts), () => ({ items: items.length, target, archive: Boolean(opts.archive) }))); },

    async moveItems(items, section, type = 'move') {
      if (items.some((i) => !isNote(i)) && !this.mayWriteRules()) { this.noticeRefusal('protected'); return null; }
      const ch = this.beginChange(), moved = items.map((i) => ({ path: i.path, kind: kindOf(i), from: this.classifier.sectionOf(i) })), notes = [], rules = { vault: false, device: false };
      for (const i of items) if (isNote(i)) notes.push(i); else moveByRule(this, i, section, rules);
      const had = rules.vault || rules.device;
      if (had) this.saveRuleChanges(ch, rules, items);
      await runBounded(notes, BULK_CONCURRENCY, (f) => moveNote(this, f, section, ch));
      if (!had && notes.length) this.relist(notes);
      return this.endChange(ch, { type, section, items: moved });
    },

    exclusive(task) {
      const run = (this.moveQueue ?? Promise.resolve()).then(async () => { this.dropping = true; try { return await task(); } finally { this.dropping = false; } });
      this.moveQueue = run.catch(() => {});
      return run;
    },

    writeProperty(file, value, { section = null, change = null, expected } = {}) {
      this.watchWindow();
      const exp = toSection(value?.value), shown = section ?? exp ?? this.classifier.inheritedSection(file), prop = this.settings.property;
      this.setPending(file, shown, exp, value);
      const pd = this.classifier.pending.get(file);
      let bef;
      const write = (this.writes.get(file) ?? Promise.resolve())
        .then(() => this.app.fileManager.processFrontMatter(file, (fm) => {
          bef = propertyEntry(fm, prop);
          if (expected !== undefined && !sameValue(bef, expected)) throw new StalePreviewError(file.path);
          if (value && !compatibleProperty({ before: null, after: value }, prop)) throw new Error('The section property name differs.');
          if (bef && (!value || bef.key !== value.key)) delete fm[bef.key];
          if (value) placeProperty(fm, value.key, value.value, this.propertyOrder());
        }))
        .then(() => { if (!sameValue(bef, value)) change?.properties.push({ kind: 'property', path: file.path, before: bef, after: value }); else if (this.classifier.pending.get(file) === pd) this.clearPending(file); return true; })
        .catch((err) => {
          console.error('Orbit Split View: could not update properties', err);
          new Notice(err instanceof StalePreviewError ? getT().stalePlan : getT().writeFailed(file.path));
          if (this.classifier.pending.get(file) === pd) this.clearPending(file);
          if (change) change.failed = true;
          this.refresh(); return false;
        })
        .finally(() => { if (this.writes.get(file) === write) this.writes.delete(file); });
      this.writes.set(file, write);
      return write;
    },

    currentProperty(file) { const p = this.classifier.pending.get(file); if (p && 'value' in p) return p.value; const c = this.app.metadataCache.getFileCache(file); return c ? propertyEntry(c.frontmatter, this.settings.property) : undefined; },

    setPending(file, section, expect, value) {
      this.clearPending(file);
      const timer = scheduleTimeout(() => { if (this.classifier.pending.get(file)?.timer === timer) { this.classifier.pending.delete(file); this.classifier.forget(file, [file.parent]); this.relist([file]); } }, PENDING_TIMEOUT);
      this.classifier.pending.set(file, { section, expect, value, timer });
      this.classifier.forget(file, [file.parent]);
    },

    clearPending(file) { const p = this.classifier.pending.get(file); if (p) { cancelTimeout(p.timer); this.classifier.pending.delete(file); } },

    assignCreated(file, section) {
      this.classifier.forget(file, [file.parent]);
      if (this.classifier.sectionOf(file) === section || (!isNote(file) && !this.mayWriteRules())) return;
      const ch = this.beginChange(), moved = [{ path: file.path, kind: kindOf(file), from: this.classifier.sectionOf(file) }];
      const w = isNote(file) ? moveNote(this, file, section, ch) : (this.saveRuleChanges(ch, moveByRule(this, file, section), [file]), Promise.resolve());
      w.then(() => this.endChange(ch, { type: 'create', section, items: moved }));
    },

    async markItems(items, kind, set) {
      const notes = items.filter(isNote), others = items.filter((i) => !isNote(i));
      if (others.length && !this.mayWriteRules()) { this.noticeRefusal('protected'); return null; }
      await runBounded(notes, BULK_CONCURRENCY, (n) => this.writeKindTag(n, kind, set));
      if (!others.length) return null;
      const ch = this.beginChange(), rules = { vault: false, device: false }, tgt = this.settings.moves === 'device' ? 'device' : 'vault';
      for (const item of others) {
        const nx = kindRulesFor(this.vaultText, this.settings.rules, describe(item), kind, set, this.classifier.kindOf(item.parent), tgt);
        let hit = false;
        if (nx.text !== this.vaultText) { this.vaultText = nx.text; rules.vault = hit = true; }
        if (!sameLines(nx.device, this.settings.rules)) { this.settings.rules = nx.device; rules.device = hit = true; }
        if (hit) this.classifier.setRules(this.allRules());
      }
      this.saveRuleChanges(ch, rules, others);
      return this.endChange(ch, { type: 'fold', record: set, ...(kind === 'audit' ? { as: 'audit' } : {}), items: others.map((i) => ({ path: i.path, kind: kindOf(i) })) });
    },

    async writeKindTag(file, kind, set) {
      this.watchWindow();
      try { await this.app.fileManager.processFrontMatter(file, (fm) => setKindTag(fm, kind, set, this.propertyOrder())); }
      catch (err) { this.fail('tag.write', `could not update the tags of ${file.path}`, err, { path: file.path }); new Notice(getT().writeFailed(file.path)); }
    },

    async applyOps(ops, ch, { archive = false } = {}) {
      ch.paths = ch.paths ?? [];
      const kept = [];
      for (const op of ops) {
        try {
          if (op.kind === 'mkdir') {
            const cur = this.kindAt(op.path);
            if (cur === 'folder') continue;
            if (cur || await this.app.vault.adapter.exists(op.path)) throw new Error(`${op.path} is taken.`);
            await this.app.vault.createFolder(op.path); ch.paths.push({ kind: 'mkdir', path: op.path });
          } else if (op.kind === 'rmdir') {
            const f = this.vaultItem(op.path);
            if (f instanceof TFolder && !f.children.length && await removeEmptyFolderOnDisk(this.app, f, op.path)) ch.paths.push({ kind: 'rmdir', path: op.path, ...(op.into ? { into: op.into } : {}) });
            else if (this.kindAt(op.path) === 'folder') kept.push(op.path);
          } else if (op.kind === 'path') { await moveOnDisk(this, op, { archive }); ch.paths.push({ kind: 'path', from: op.from, to: op.to, folder: op.folder }); }
        } catch (err) {
          this.fail('move.failed', 'could not move', err, { op: op.kind, path: op.from ?? op.path, to: op.to });
          new Notice(getT().moveFailed(op.from ?? op.path), 10e3); ch.failed = true; return { kept, ok: false };
        }
      }
      return { kept, ok: true };
    },

    async relinkMoves(paths = []) {
      const moves = paths.filter((o) => o.kind === 'path');
      if (!moves.length) return;
      const fwdFrom = (p, s = 0) => { let c = p; for (let j = s; j < moves.length; j++) c = renamedPath(c, moves[j].from, moves[j].to); return c; };
      const forward = (p) => fwdFrom(p, 0), notes = new Map();
      moves.forEach((m, i) => walkNotes(this.vaultItem(fwdFrom(m.to, i + 1)), (f) => { if (!notes.has(f.path)) { const tr = traceOps(moves, f.path); if (tr.path) notes.set(f.path, tr.path); } }));
      const exists = (p) => this.kindAt(p) !== null;
      let slice = nowMs();
      for (const [p, before] of notes) {
        const file = this.vaultItem(p), cache = file instanceof TFile ? this.app.metadataCache?.getFileCache?.(file) : undefined;
        if (!(file instanceof TFile) || parentOf(p) === parentOf(before)) continue;
        if (cache && ![...(cache.links ?? []), ...(cache.embeds ?? [])].some((e) => typeof e?.original === 'string' && /^!?\[(?!\[)/.test(e.original) && e.original.includes(']('))) continue;
        if (nowMs() - slice > YIELD_MS) { await new Promise((r) => scheduleTimeout(r, 0)); slice = nowMs(); }
        try {
          const text = await this.app.vault.cachedRead(file), upd = relinkMoved(text, before, p, { exists, moved: forward });
          if (upd !== text) await this.app.vault.process(file, (c) => (c === text ? upd : relinkMoved(c, before, p, { exists, moved: forward })));
        } catch (err) { this.fail('relink.failed', `could not update the links of ${p}`, err, { path: p }, 'warn'); }
      }
    },
  };
};
