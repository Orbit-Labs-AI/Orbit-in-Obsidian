import { createAdapter } from "../../../orbit-testkit/adapter.mjs";
import { createClock } from "../../../orbit-testkit/clock.mjs";
import { printsAs } from "../../../orbit-testkit/print.mjs";
import { createProgram } from "../../../orbit-testkit/program.mjs";

export const task = (extra = {}) => ({ title: "Ship feature", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1024, archived: false, ...extra });
export const decision = (extra = {}) => ({ title: "Which plan?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...extra });
export const ballot = (decisionId, extra = {}) => ({ decisionId, choices: ["a"], otherText: "", withdrawn: false, ...extra });
export const comment = (taskId, extra = {}) => ({ taskId, text: "**Review** $x^2$", deleted: false, ...extra });

export function createCopy(t, { login = "alice", files = {}, clock = createClock(), layout = 2, options = {} } = {}) {
  const program = createProgram({ files, clock }), { disk } = program, adapter = createAdapter(disk, { clock: program.time });
  const stores = program.source("orbit-core/collab/store-layout.js"), { Journal } = program.source("orbit-core/collab/journal.js");
  stores.setStoreRoot("Collaboration");
  stores.setLayout(layout);
  const opened = [];
  t.after(async () => {
    for (const journal of opened) await journal.dispose();
    disk.dispose();
  });
  const copy = printsAs({
    clock, disk, login,
    source: program.source,
    newId: program.source("orbit-core/runtime/ids.js").newId,
    placeOf: (kind, id, at) => stores.recordPath(layout, kind, id, at ?? new Date(clock.now()).toISOString()),
    open(more = {}) {
      const journal = new Journal({ adapter, actor: () => copy.login, checkIgnore: async () => false, ...options, ...more });
      opened.push(journal);
      return journal;
    },
    files: () => Object.fromEntries(Object.entries(disk.tree()).filter(([path]) => !path.startsWith(".obsidian/"))),
    writes: () => disk.log.filter(entry => entry.write).map(entry => entry.label),
    receive(arrived) {
      const paths = Object.keys(arrived).filter(path => disk.text(path) !== arrived[path]);
      for (const path of paths) disk.outside.write(path, arrived[path]);
      return paths;
    },
    async pull(other) {
      copy.receive(other.files());
      await copy.journal.refresh();
    },
    clone: (who = copy.login) => createCopy(t, { login: who, files: copy.files(), clock, layout, options }),
  }, () => `${copy.login}'s copy of the store with ${disk.paths().length} files`);
  copy.journal = copy.open();
  return copy;
}
