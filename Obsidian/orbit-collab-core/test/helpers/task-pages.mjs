import { createClock } from "../../../orbit-testkit/clock.mjs";
import { createObsidian } from "../../../orbit-testkit/obsidian.mjs";
import { parseYaml } from "../../../orbit-testkit/obsidian/yaml.mjs";

export const TASK_PAGE = "Team/Alice A (@alice)/任务与待办.md";
export const taskId = n => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
export const periodPage = period => TASK_PAGE.replace("任务与待办", `已完成任务 ${period}`);
const FRONT = "---\nOwner: alice\norbit_kind: personal-tasks\n---\n";

export async function startVault(t, { now, fill = () => {}, metadataDelay = 0 }) {
  const host = createObsidian({ clock: createClock({ now }), metadataDelay }), { source } = host.sandbox(), store = source("orbit-collab-core/store-layout.js");
  t.after(() => host.dispose());
  store.setStoreRoot("Collaboration");
  store.setLayout(2);
  fill(host.disk, source);
  await host.start();
  await host.clock.advance(1);
  const { app, clock, disk, vault } = host, { adapter } = vault;
  const service = {
    app, vault, adapter, actor: "alice", disposed: false, fileAt: path => vault.getAbstractFileByPath(path), readyAccess: async () => {}, indexReady: async () => {},
    assertActor(actor) { if (service.actor !== actor) throw new Error("Identity changed before the workspace write."); },
    ensureFolder: async path => { for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1)) await adapter.mkdir(path.slice(0, at)); await adapter.mkdir(path); },
  };
  return { clock, disk, vault, source, service };
}

export async function taskPages(t, { now, pages, files = {}, metadataDelay }) {
  const f = await startVault(t, { now, metadataDelay, fill(disk, source) {
    const { appendTask } = source("orbit-core/collab/personal-tasks.js");
    const task = ({ id, title = `Task ${id}`, status = "todo", at, ...more }) => ({ version: 1, id: taskId(id), owner: "alice", title, status, assignees: ["alice"], permission: "team", editors: [], priority: "none", createdAt: at, updatedAt: at, ...more });
    for (const [path, tasks] of Object.entries(pages)) disk.outside.write(path, tasks.reduce((text, values) => appendTask(text, task(values), ""), FRONT));
    for (const [path, text] of Object.entries(files)) disk.outside.write(path, text);
  } });
  const { digest, scanMarkdown, splitFrontmatter } = f.source("orbit-core/collab/markdown.js"), { documentOwner } = f.source("orbit-core/collab/document-metadata.js"), { parsePersonalTasks } = f.source("orbit-core/collab/personal-tasks.js");
  const { vault, disk, service } = f, told = { audits: [], explained: [], warnings: [], admitted: [] };
  Object.assign(service, {
    plugin: { validateNotePath: path => path }, diagnostics: [], quarantine: new Map(), scope: { maxFileBytes: 1048576 }, records: new Map(), documents: new Map(), files: new Map(), recordsRevision: 0,
    historyStore: { touched: async () => new Map() }, members: () => [], get: id => service.records.get(id) || null,
    movesRead: async () => true, enqueue: async work => work(), queueEdit: async (path, work) => work(), queueEdits: async (paths, work) => work(),
    assertSourceEditor(record, file, actor) { service.assertActor(actor); if (file?.path !== record.source.path) throw new Error("Source moved."); },
    assertEditorClean() {}, assertEditDoc() {}, assertAccess() {}, accessDoc: () => undefined, allowedSource: () => true, admitTaskPage: path => told.admitted.push(path),
    staleRelations: () => null, metaHints: () => [], taskContext: path => ({ path, parent: null }), parentLink: () => undefined,
    localFile: name => `.obsidian/plugins/orbit-identity/${name}`, localHiddenRoots: () => [".obsidian"], warn: event => told.warnings.push(event),
    audit: async data => { told.audits.push(data.action); }, explain: ids => told.explained.push(...ids),
    documentSnapshot(path, raw) {
      const hash = digest(raw);
      return { values: { owner: documentOwner(splitFrontmatter(raw, parseYaml).properties), permission: "team", editors: [] }, assignees: [], source: { path, documentHash: hash, editorHash: hash } };
    },
    parsedRecords: (path, raw) => scanMarkdown(path, raw, parseYaml),
    prepareWritten(path, text) { service.parsedRecords(path, text); return text; },
    async scan() {
      for (const list of [service.records, service.documents, service.files]) list.clear();
      for (const file of vault.getMarkdownFiles()) {
        const raw = await vault.read(file);
        service.files.set(file.path, digest(raw));
        service.documents.set(file.path, { ...service.documentSnapshot(file.path, raw), file });
        for (const record of service.parsedRecords(file.path, raw)) service.records.set(record.id, record);
      }
      service.recordsRevision++;
    },
  });
  await service.scan();
  const titles = path => (disk.exists(path) ? parsePersonalTasks(disk.text(path)).tasks.map(({ data }) => data.title).sort() : null);
  return { ...f, told, titles };
}
