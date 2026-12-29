import { changed, connection, forgeModule, github } from "../../contracts/forge.ts";
import { projects } from "../../contracts/project.ts";
import { createTask, tasks, updateTask } from "../../contracts/task.ts";
import { implement, Refusal } from "../../kernel/index.ts";
import { clipboard } from "../../contracts/services.ts";
import { screens, toast } from "../../ui/index.ts";
import { stateActs } from "./acts/state.ts";
import { wordsActs } from "./acts/words.ts";
import { address, allows, bound, itemKey, linked, urlOf } from "./display.ts";
import { detail } from "./item/page.ts";
import { view } from "./view.ts";
import { empty } from "./client.ts";
import { doings } from "./once.ts";
import { others } from "./asked.ts";
import { makePlan } from "./publish/plan.ts";
import { listPublishedNotes, recordPublicationWrite } from "./publish/records.ts";
import { publishNoteReach } from "./publish/send.ts";
import { openPublishWindow } from "./publish/window.ts";
import { PullReader } from "./pull.ts";
import { RepositoryReader } from "./repository.ts";
import { account, Session } from "./session.ts";

export default implement(forgeModule, ctx => {
  let sessionInstance: Session | undefined;
  let pullInstance: PullReader | undefined;
  let repoInstance: RepositoryReader | undefined;
  let detailInstance: ReturnType<typeof detail> | undefined;
  const getSession = () => (sessionInstance ??= new Session(ctx));
  const getPullReader = () => (pullInstance ??= new PullReader(ctx, getSession()));
  const getRepoReader = () => (repoInstance ??= new RepositoryReader(ctx, getSession()));
  const getDetail = () => (detailInstance ??= detail(ctx, getSession()));
  const observers = new Set<() => void>();
  const extra = others(ctx, getSession());
  const lineOf: Session["lineOf"] = confirmed => getSession().lineOf(confirmed);
  const afterAct = (repo: string, number?: number) => getSession().refreshAfterAct(repo, number);
  ctx.hear(changed, () => { for (const refresh of observers) refresh(); });
  return {
    alarms: extra.alarms,
    operations: {
      ...doings,
      ...extra.operations,
      ...wordsActs(lineOf, afterAct),
      ...stateActs(lineOf, afterAct),
      checkNote: async (input, eye) => (await makePlan(ctx, getSession(), input, eye, { forAgent: !!eye.by.agent })).plan,
      publishNote: { run: (input, turn) => publishNoteReach(ctx, getSession(), afterAct).run(input, turn) },
      recordPublication: recordPublicationWrite,
      listPublished: (input, eye) => listPublishedNotes(ctx, input, eye),
      async openPublish(input, eye) {
        const ui = ctx.use(screens);
        const open = () => { openPublishWindow(ctx, getSession(), input); };
        if (!eye.by.agent) { open(); return { shown: "here" }; }
        toast(ui.here, {
          key: "forge.open-publish",
          text: ["Agent 准备好了笔记发布窗口。", "Your agent prepared the GitHub publish window."],
          action: { label: ["打开发布窗口", "Open publish window"], onPress: open },
          lasting: true,
        });
        return { shown: "offered" };
      },
      getPull: (input, eye) => eye.by.person === ctx.me && bound(eye, input.repository)
        ? getPullReader().read(input, eye.signal)
        : Promise.resolve({ source: "none", checked: 0, partial: false, problem: "denied", head: null, files: [], commits: [], checks: [], threads: [] }),
      getRepository: (input, eye) => eye.by.person === ctx.me && bound(eye, input.repository)
        ? getRepoReader().read(input, eye.signal)
        : Promise.resolve({ source: "none", checked: 0, partial: false, problem: "denied", branch: null, head: null, checks: "unknown", private: false, writes: false }),
      async openGitHub(input, eye) {
        const ui = ctx.use(screens), open = () => ui.open(github, input);
        if (!eye.by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "forge.open", text: ["Agent 想给你看 GitHub 条目。", "Your agent has GitHub items to show you."],
          action: { label: ["打开 GitHub", "Open GitHub"], onPress: open }, lasting: true });
        return { shown: "offered" };
      },
      async copyLink({ repository: repo, number, of }, eye) {
        if (eye.by.person !== ctx.me || !bound(eye, repo)) throw new Refusal("missing", { zh: "请先查看条目。", en: "Read the item first." });
        if (of && ("whole" in of || "branch" in of)) {
          await ctx.use(clipboard).write({ text: urlOf(repo, { kind: "pull", number }, of) });
          return;
        }
        const item = getSession().find(repo, number);
        if (!item) throw new Refusal("missing", { zh: "请先查看条目。", en: "Read the item first." });
        await ctx.use(clipboard).write({ text: urlOf(repo, item, of) });
      },
      rotate(tx) {
        if (tx.by.person !== ctx.me) throw new Refusal("person-only", "Only the current person can change accounts.");
        const row = tx.get(connection, account), revision = (row?.revision ?? 0) + 1;
        if (row) tx.change(connection, account, { revision, copies: [] });
        else tx.create(connection, { revision }, { key: account });
        return { revision };
      },
      keepCopies(tx, { revision }) {
        const copies = sessionInstance?.copies;
        if (copies && tx.by.person === ctx.me && tx.get(connection, account)?.revision === revision)
          tx.change(connection, account, { copies });
      },
      readGitHub: (input, eye) => eye.by.person === ctx.me && bound(eye, input.repository)
        ? getSession().read(input.repository, input.number, input.mode) : empty("denied"),
      linkItem(tx, { repository: repo, number, project, task, wait }) {
        const key = itemKey(repo, number), row = tx.get(projects, project);
        if (!row || row.archived || !allows(row.repositories, repo) || key.length > 200 || !getSession().find(repo, number) || tx.by.person !== ctx.me)
          throw new Refusal("missing", { zh: "请先重新查看项目中的 GitHub 条目。", en: "Read the GitHub item in this project again first." });
        if (task) {
          const existing = tx.get(tasks, task);
          if (!existing || existing.archived) throw new Refusal("missing", { zh: "请选择未归档的任务。", en: "Choose a task outside the archive." });
          if (!(wait ? existing.prerequisites.includes(key) : linked(existing, key)))
            tx.do(updateTask, { tasks: [task], set: wait ? { prerequisites: { add: [key] } } : { related: { add: [key] } } });
          return { task };
        }
        for (const other of tx.all(tasks)) if (!other.archived && linked(other, key)) return { task: other.key };
        const made = tx.do(createTask, { title: repo + "#" + number, project, ...(wait ? { prerequisites: [key] } : { related: [key] }) });
        return { task: made.tasks[0]! };
      },
    },
    gives: {
      ...extra.gives,
      "forge.entry": { change: (token, caller, press) => getSession().change(token, caller, press) },
      "forge.github": (screen, stay) => view(ctx, getSession())(screen, stay),
      "forge.item": {
        watch: (key, stay, show) => getDetail().watch(key, stay, show),
        parts: {
          conversation: { draw: (screen, stay) => getDetail().parts.conversation!.draw!(screen, stay) },
          changes: { draw: (screen, stay) => getDetail().parts.changes!.draw!(screen, stay) },
          tasks: { draw: (screen, stay) => getDetail().parts.tasks!.draw!(screen, stay) },
        },
        choices: () => [],
        nameOf: (_, value) => String(value),
      },
      "forge.ties": {
        address: key => address(key) ? key.slice(7) : undefined,
        watch(_, refresh) { observers.add(refresh); return () => { observers.delete(refresh); }; },
        read(key, look) {
          const point = address(key);
          if (!point || look.by.person !== ctx.me) return;
          const found = getSession().find(point.repository, point.number);
          if (found) return { title: key.slice(7), state: found.state === "open" ? "open" : "finished" };
        },
      },
    },
  };
});
