import { oldPublications } from "./old.ts";
import { changed, connectGitHub, connection, forgeModule, github, oldPublicationWriter } from "../../contracts/forge.ts";
import { copiesCleared } from "../../contracts/forge-act.ts";
import { projects } from "../../contracts/project.ts";
import { createTask, tasks, updateTask } from "../../contracts/task.ts";
import { implement, Refusal, type Tx } from "../../kernel/index.ts";
import { clipboard } from "../../contracts/services.ts";
import { screens, toast } from "../../ui/index.ts";
import { stateActs } from "./acts/state.ts";
import { wordsActs } from "./acts/words.ts";
import { others } from "./asked.ts";
import { empty } from "./client.ts";
import { accountLines, clearLines, connectDialog } from "./connection/page.ts";
import { address, allows, bound, itemKey, linked, urlOf } from "./display.ts";
import { detail } from "./item/page.ts";
import { doings } from "./once.ts";
import { makePlan } from "./publish/plan.ts";
import { listPublishedNotes, recordPublicationWrite } from "./publish/records.ts";
import { publishNoteReach } from "./publish/send.ts";
import { openPublishWindow } from "./publish/window.ts";
import { PullReader } from "./pull.ts";
import { RepositoryReader } from "./repository.ts";
import { Session } from "./session.ts";
import { view } from "./view.ts";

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
  const refreshTies = () => { for (const refresh of observers) refresh(); };
  const extra = others(ctx, getSession());
  const lineOf: Session["lineOf"] = confirmed => getSession().lineOf(confirmed);
  const afterAct = (repo: string, number?: number) => getSession().refreshAfterAct(repo, number);
  const changeAccount = (tx: Tx, old = false) => {
    if (tx.by.person !== ctx.me) throw new Refusal("person-only", "Only the current person can change accounts.");
    const session = getSession();
    const row = tx.get(connection, session.key), revision = (row?.revision ?? 1) + 1;
    const fields = { revision, copies: [], blocked: true, active: null, old: !!(old || row?.old) };
    if (row) tx.change(connection, session.key, fields);
    else tx.create(connection, { ...fields, cleared: 0 }, { key: session.key });
    return { revision };
  };
  ctx.hear(changed, refreshTies);
  ctx.hear(copiesCleared, refreshTies);
  return {
    alarms: extra.alarms,
    operations: {
      importTeamPublications: oldPublicationWriter.take, importSoloPublications: oldPublicationWriter.take,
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
        const gate = getSession().identityGate();
        if (gate.waiting) return { connected: false, problem: "denied", waitingIdentity: true };
        const reply = await getSession().opened();
        if ("login" in reply) return { connected: true, login: reply.login, waitingIdentity: false };
        return { connected: false, problem: reply.problem, waitingIdentity: false };
      },
      accountMatch(_, eye) {
        if (eye.by.person !== ctx.me) return { expected: null, connected: null, pending: null, matched: false, alternate: false };
        return getSession().matchStatus();
      },
      retryConnection({ now }, eye) {
        if (eye.by.person !== ctx.me) {
          return { status: "signed-out" as const, retryAt: null, attempts: 0, guidance: { zh: "只有当前用户可以查看或重试 GitHub 连接。", en: "Only the current user can inspect or retry the GitHub connection." } };
        }
        return getSession().retryStatus(!!now);
      },
      memberScope(_, eye) {
        if (eye.by.person !== ctx.me) return { isolated: false, storageKey: "", connected: false, copyCount: 0 };
        return getSession().memberScope();
      },
      identityGate() {
        return getSession().identityGate();
      },
      async copyLink({ repository: repo, number, of }, eye) {
        if (eye.by.person !== ctx.me || !bound(eye, repo)) throw new Refusal("missing", { zh: "请先查看条目。", en: "Read the item first." });
        const session = getSession();
        if (of && ("whole" in of || "branch" in of)) {
          await ctx.use(clipboard).write({ text: urlOf(repo, { kind: "pull", number }, of, session.host) });
          return;
        }
        const item = session.find(repo, number);
        if (!item) throw new Refusal("missing", { zh: "请先查看条目。", en: "Read the item first." });
        await ctx.use(clipboard).write({ text: urlOf(repo, item, of, session.host) });
      },
      disconnectGitHub: tx => changeAccount(tx),
      rotate: {
        look: ({ discover }, eye) => getSession().prepareSignIn(discover, eye),
        do: (tx, { old }) => changeAccount(tx, old),
      },
      keepCopies(tx, { revision }) {
        const session = getSession();
        const row = tx.get(connection, session.key);
        if (tx.by.person !== ctx.me || (row?.revision ?? 1) !== revision) return;
        if (row) tx.change(connection, session.key, session.saved);
        else tx.create(connection, { ...session.saved, revision, cleared: 0, old: false }, { key: session.key });
      },
      getAccount(_, eye) {
        const session = getSession();
        return { account: eye.by.person === ctx.me && eye.get(connection, session.key) ? session.info : null };
      },
      clearCopies(tx) {
        if (tx.by.person !== ctx.me) throw new Refusal("not-allowed", "Only the current member can clear these copies.");
        const session = getSession();
        const row = tx.get(connection, session.key);
        if (row) tx.change(connection, session.key, { copies: [], cleared: row.cleared + 1 });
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
      "forge.consumer-hub": getSession().consumers(),
      "forge.account": accountLines(ctx, getSession()),
      "forge.connect": connectDialog(ctx, getSession()),
      "forge.entry": {
        change: (token, caller, press, base) => getSession().change(token, caller, press, base),
        opened: () => getSession().opened(),
      },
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
      "forge.maintenance": clearLines,
      "forge.old": oldPublications,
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
