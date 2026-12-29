import { connection, forgeModule } from "../../contracts/forge.ts";
import { projects, repository } from "../../contracts/project.ts";
import { createTask, tasks, updateTask, type Task } from "../../contracts/task.ts";
import { implement, Refusal, type Key, type Look } from "../../kernel/index.ts";
import { empty } from "./client.ts";
import { account, Session } from "./session.ts";

export const itemKey = (repo: string, number: number): Key<"github"> => `github:${repo.toLowerCase()}#${number}`;
export function address(key: string) {
  const match = /^github:(.+)#([1-9]\d*)$/.exec(key);
  return match && repository(match[1]!) && Number.isSafeInteger(Number(match[2])) ? { repository: match[1]!, number: Number(match[2]) } : undefined;
}
export const linked = (row: Task, key: Key<"github">) => row.related.includes(key) || row.prerequisites.includes(key);
const allows = (names: readonly string[], repo: string) => names.some(name => name.toLowerCase() === repo.toLowerCase());
export const bound = (look: Look, repo: string) => {
  for (const project of look.all(projects)) if (!project.archived && allows(project.repositories, repo)) return project;
};

export default implement(forgeModule, ctx => {
  const session = new Session(ctx);
  return {
    operations: {
      rotate(tx) {
        if (tx.by.person !== ctx.me) throw new Refusal("person-only", "Only the current person can change accounts.");
        const row = tx.get(connection, account), revision = (row?.revision ?? 0) + 1;
        if (row) tx.change(connection, account, { revision });
        else tx.create(connection, { revision }, { key: account });
        return { revision };
      },
      readGitHub: (input, eye) => eye.by.person === ctx.me && bound(eye, input.repository)
        ? session.read(input.repository, input.number, input.mode) : empty("denied"),
      linkItem(tx, { repository: repo, number, project, task, wait }) {
        const key = itemKey(repo, number), row = tx.get(projects, project);
        if (!row || row.archived || !allows(row.repositories, repo) || key.length > 200 || !session.find(repo, number) || tx.by.person !== ctx.me)
          throw new Refusal("missing", { zh: "请先重新查看项目中的 GitHub 条目。", en: "Read the GitHub item in this project again first." });
        if (task) {
          const existing = tx.get(tasks, task);
          if (!existing || !(wait ? existing.prerequisites.includes(key) : linked(existing, key)))
            tx.do(updateTask, { tasks: [task], set: wait ? { prerequisites: { add: [key] } } : { related: { add: [key] } } });
          return { task };
        }
        for (const other of tx.all(tasks)) if (linked(other, key)) return { task: other.key };
        const made = tx.do(createTask, { title: repo + "#" + number, project, ...(wait ? { prerequisites: [key] } : { related: [key] }) });
        return { task: made.tasks[0]! };
      },
    },
    gives: {
      "forge.entry": { change: session.change },
      "forge.ties": {
        read(key, look) {
          const point = address(key);
          if (!point || look.by.person !== ctx.me) return;
          const found = session.find(point.repository, point.number);
          if (found) return { title: key.slice(7), state: found.state === "open" ? "open" : "finished" };
        },
      },
    },
  };
});
