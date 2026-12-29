import { changed, connectGitHub, connection, forgeModule, github } from "../../contracts/forge.ts";
import { projects } from "../../contracts/project.ts";
import { createTask, tasks, updateTask } from "../../contracts/task.ts";
import { implement, Refusal } from "../../kernel/index.ts";
import { clipboard } from "../../contracts/services.ts";
import { screens, toast } from "../../ui/index.ts";
import { stateActs } from "./acts/state.ts";
import { wordsActs } from "./acts/words.ts";
import { address, allows, bound, itemKey, linked, urlOf } from "./display.ts";
import { detail, view } from "./view.ts";
import { empty } from "./client.ts";
import { doings } from "./once.ts";
import { makePlan } from "./publish/plan.ts";
import { listPublishedNotes, recordPublicationWrite } from "./publish/records.ts";
import { publishNoteReach } from "./publish/send.ts";
import { openPublishWindow } from "./publish/window.ts";
import { PullReader } from "./pull.ts";
import { RepositoryReader } from "./repository.ts";
import { Session } from "./session.ts";
import { copiesCleared } from "../../contracts/forge-act.ts";
import { accountLines, clearLines, connectDialog } from "./connection/page.ts";

export default implement(forgeModule, ctx => {
  const session = new Session(ctx), observers = new Set<() => void>();
  const pullReader = new PullReader(ctx, session), repoReader = new RepositoryReader(ctx, session);
  const afterAct = (repo: string, number?: number) => session.refreshAfterAct(repo, number);
  const refreshTies = () => { for (const refresh of observers) refresh(); };
  ctx.hear(changed, refreshTies);
  ctx.hear(copiesCleared, refreshTies);
  return {
    operations: {
      ...doings,
      ...wordsActs(session.lineOf, afterAct),
      ...stateActs(session.lineOf, afterAct),
      checkNote: async (input, eye) => (await makePlan(ctx, session, input, eye, { forAgent: !!eye.by.agent })).plan,
      publishNote: publishNoteReach(ctx, session, afterAct),
      recordPublication: recordPublicationWrite,
      listPublished: (input, eye) => listPublishedNotes(ctx, input, eye),
      async openPublish(input, eye) {
        const ui = ctx.use(screens);
        const open = () => { openPublishWindow(ctx, session, input); };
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
        ? pullReader.read(input, eye.signal)
        : Promise.resolve({ source: "none", checked: 0, partial: false, problem: "denied", head: null, files: [], commits: [], checks: [], threads: [] }),
      getRepository: (input, eye) => eye.by.person === ctx.me && bound(eye, input.repository)
        ? repoReader.read(input, eye.signal)
        : Promise.resolve({ source: "none", checked: 0, partial: false, problem: "denied", branch: null, head: null, checks: "unknown", private: false, writes: false }),
      async openGitHub(input, eye) {
        const ui = ctx.use(screens), open = () => ui.open(github, input);
        if (!eye.by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "forge.open", text: ["Agent 想给你看 GitHub 条目。", "Your agent has GitHub items to show you."],
          action: { label: ["打开 GitHub", "Open GitHub"], onPress: open }, lasting: true });
        return { shown: "offered" };
      },
      async openConnect(_, eye) {
        if (!ctx.has(screens)) return { shown: "offered" };
        const ui = ctx.use(screens), open = () => ui.open(connectGitHub, {});
        if (!eye.by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "forge.open-connect", text: ["Agent 请求你连接 GitHub 账号。", "Your agent wants you to connect a GitHub account."],
          action: { label: ["连接 GitHub", "Connect GitHub"], onPress: open }, lasting: true });
        return { shown: "offered" };
      },
      async autoConnect(_, eye) {
        if (eye.by.person !== ctx.me) return { connected: false, problem: "denied", waitingIdentity: false };
        const gate = session.identityGate();
        if (gate.waiting) return { connected: false, problem: "denied", waitingIdentity: true };
        const reply = await session.opened();
        if ("login" in reply) return { connected: true, login: reply.login, waitingIdentity: false };
        return { connected: false, problem: reply.problem, waitingIdentity: false };
      },
      accountMatch(_, eye) {
        if (eye.by.person !== ctx.me) return { expected: null, connected: null, pending: null, matched: false, alternate: false };
        return session.matchStatus();
      },
      retryConnection({ now }, eye) {
        if (eye.by.person !== ctx.me) {
          return { status: "signed-out" as const, retryAt: null, attempts: 0, guidance: { zh: "只有当前用户可以查看或重试 GitHub 连接。", en: "Only the current user can inspect or retry the GitHub connection." } };
        }
        return session.retryStatus(!!now);
      },
      memberScope(_, eye) {
        if (eye.by.person !== ctx.me) return { isolated: false, storageKey: "", connected: false, copyCount: 0 };
        return session.memberScope();
      },
      identityGate() {
        return session.identityGate();
      },
      disconnectGitHub(tx) {
        if (tx.by.person !== ctx.me) throw new Refusal("person-only", "Only the current person can change accounts.");
        const row = tx.get(connection, session.key), revision = (row?.revision ?? 1) + 1;
        const fields = { revision, copies: [], blocked: true, active: null, old: !!(row?.old) };
        if (row) tx.change(connection, session.key, fields);
        else tx.create(connection, { ...fields, cleared: 0 }, { key: session.key });
        return { revision };
      },
      async copyLink({ repository: repo, number, of }, eye) {
        if (eye.by.person !== ctx.me || !bound(eye, repo)) throw new Refusal("missing", { zh: "请先查看条目。", en: "Read the item first." });
        if (of && ("whole" in of || "branch" in of)) {
          await ctx.use(clipboard).write({ text: urlOf(repo, { kind: "pull", number }, of, session.host) });
          return;
        }
        const item = session.find(repo, number);
        if (!item) throw new Refusal("missing", { zh: "请先查看条目。", en: "Read the item first." });
        await ctx.use(clipboard).write({ text: urlOf(repo, item, of, session.host) });
      },
      rotate: {
        look: ({ discover }, eye) => session.prepareSignIn(discover, eye),
        do(tx, { old }) {
          if (tx.by.person !== ctx.me) throw new Refusal("person-only", "Only the current person can change accounts.");
          const row = tx.get(connection, session.key), revision = (row?.revision ?? 1) + 1;
          const fields = { revision, copies: [], blocked: true, active: null, old: !!(old || row?.old) };
          if (row) tx.change(connection, session.key, fields);
          else tx.create(connection, { ...fields, cleared: 0 }, { key: session.key });
          return { revision };
        },
      },
      keepCopies(tx, { revision }) {
        const row = tx.get(connection, session.key);
        if (tx.by.person !== ctx.me || (row?.revision ?? 1) !== revision) return;
        if (row) tx.change(connection, session.key, session.saved);
        else tx.create(connection, { ...session.saved, revision, cleared: 0, old: false }, { key: session.key });
      },
      getAccount(_, eye) {
        return { account: eye.by.person === ctx.me && eye.get(connection, session.key) ? session.info : null };
      },
      clearCopies(tx) {
        if (tx.by.person !== ctx.me) throw new Refusal("not-allowed", "Only the current member can clear these copies.");
        const row = tx.get(connection, session.key);
        if (row) tx.change(connection, session.key, { copies: [], cleared: row.cleared + 1 });
      },
      readGitHub: (input, eye) => eye.by.person === ctx.me && bound(eye, input.repository)
        ? session.read(input.repository, input.number, input.mode) : empty("denied"),
      linkItem(tx, { repository: repo, number, project, task, wait }) {
        const key = itemKey(repo, number), row = tx.get(projects, project);
        if (!row || row.archived || !allows(row.repositories, repo) || key.length > 200 || !session.find(repo, number) || tx.by.person !== ctx.me)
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
      "forge.consumer-hub": session.consumers(),
      "forge.entry": { change: session.change, opened: session.opened },
      "forge.account": accountLines(ctx, session),
      "forge.maintenance": clearLines,
      "forge.connect": connectDialog(ctx, session),
      "forge.github": view(ctx, session),
      "forge.item": detail(ctx, session),
      "forge.ties": {
        address: key => address(key) ? key.slice(7) : undefined,
        watch(_, refresh) { observers.add(refresh); return () => { observers.delete(refresh); }; },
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
