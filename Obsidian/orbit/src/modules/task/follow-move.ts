import { preparedFollow, type Follow, type Transit } from "../../contracts/compose-follow.ts";
import { followTask, tasks, type FileKey, type Home, type TaskKey } from "../../contracts/task.ts";
import { digest } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";

function linesOf(text: string) {
  const tree = parse(text), lines = [];
  for (const block of tree.blocks()) {
    if (block.kind !== "item" || block.checkbox === null) continue;
    const { from } = tree.locate(block);
    const line = text.lastIndexOf("\n", from - 1) + 1, next = text.indexOf("\n", from), to = next < 0 ? text.length : next;
    const ids = tree.marks(block).filter(mark => mark.kind !== "orbit-task" && mark.from < to);
    const tasks = ids.flatMap(mark => mark.kind === "orbit-id" ? ["task:" + mark.value]
      : mark.value.startsWith("orbit-") ? ["task:" + mark.value.slice(6)] : []);
    lines.push({ from, to, identified: !!ids.length, tasks, at: digest(text.slice(line, to)) });
  }
  return lines;
}

export function homeAt(key: TaskKey, home: Home, text: string, blocks: Transit["blocks"], file: FileKey, back: boolean, lines = linesOf(text)): Home | null {
  if (home.as !== "line") return null;
  const matches = lines.filter(line => line.tasks.includes(key));
  const identified = matches.length || home.words.includes("^orbit-") || home.words.includes("<!-- orbit-id:");
  const found = identified ? matches : lines.filter(line => !line.identified && line.at === home.at);
  if (found.length !== 1 || found[0]!.tasks.length > 1) return null;
  const line = found[0]!;
  const covered = blocks.some(pair => {
    const start = back ? pair.start : pair.now, end = back ? pair.end : pair.until;
    return start != null && end != null && line.from >= start && line.to <= end;
  });
  return covered ? { ...home, file } : null;
}

export function taskMoves() {
  const prepared = preparedFollow(followTask);
  const follow: Follow = async (route, eye) => {
    if (!route.allowed(eye)) return null;
    const lines = linesOf(route.text), changes: { key: TaskKey; home: Home; next: Home }[] = [];
    const prior = new Map<TaskKey, Home>(route.prior ? JSON.parse(route.prior) : []);
    for (const row of eye.all(tasks, "shared")) {
      if (row.$.private || row.home?.file !== route.from || row.$.open.length) continue;
      const home = row.home, before = prior.get(row.key);
      if (route.back && (!before || before.file !== route.to || before.words !== home.words || before.at !== home.at)) continue;
      const next = homeAt(row.key, home, route.text, route.blocks, route.to, route.back, lines);
      if (next) changes.push({ key: row.key, home, next });
    }
    if (!changes.length) return null;
    return prepared.plan(route.move, changes.map(({ key, home }) => [key, home]), tx => {
      if (!route.allowed(tx.visible)) return 0;
      let count = 0;
      for (const { key, home, next } of changes) {
        const row = tx.get(tasks, key);
        if (!row || row.$.private || row.$.open.length || JSON.stringify(row.home) !== JSON.stringify(home)) continue;
        tx.change(tasks, key, { home: next });
        count++;
      }
      return count;
    });
  };
  return { follow, write: prepared.write };
}
