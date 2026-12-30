import { attempts, settleAttempt } from "../../../contracts/forge-act.ts";
import { checkNote, openPublish, publishAs, publishNote, publishSteps, stops as stopText, type PublishPlan, type Ticked } from "../../../contracts/forge-publish.ts";
import { fields } from "../../../contracts/editor.ts";
import { surroundings } from "../../../contracts/services.ts";
import { openGitHub } from "../../../contracts/forge.ts";
import type { Context, Of, Stay } from "../../../kernel/index.ts";
import { taken, type Taken } from "../../../shared/outgoing.ts";
import {
  ActionRow, AlertBar, Button, Checkbox, Disclosure, LoadingState, Native, Picker, PlainField, Segmented, SettingSheet,   asWritten, counted, fill, h, openDialog, pair, screens, sentence, state, toast, WritingField, type Child, type Exit, type Fold, type From, type Opened, type State, type Words,
} from "../../../ui/index.ts";
import { destination } from "../display.ts";
import { keyOf } from "../once.ts";
import type { Session } from "../session.ts";

type OpenInput = Of<typeof openPublish.input>;

const words = {
  title: ["发布到 GitHub", "Publish to GitHub"],
  preview: ["预览", "Preview"],
  markdown: ["Markdown", "Markdown"],
  mode: ["预览方式", "View"],
  as: ["发布形式", "Publish as"],
  repository: ["GitHub 仓库", "GitHub repository"],
  path: ["仓库内路径", "Path in repository"],
  into: ["目标拉取请求", "Pull request"],
  newPull: ["新建拉取请求", "New pull request"],
  prTitle: ["标题", "Title"],
  prBody: ["说明", "Description"],
  staysHere: ["留在这里的内容", "Stays here"],
  files: ["将要发出的文件", "Files to send"],
  replace: ["覆盖仓库里已有文件", "Replace existing file"],
  publishAs: ["发布到 {repo}（@{login}）", "Publish to {repo} as @{login}"],
  checking: ["正在生成发布方案…", "Preparing publish plan…"],
  published: ["已发布为 {repo}#{n}", "Published as {repo}#{n}"],
  connect: ["连接 GitHub", "Connect GitHub"],
  resume: ["继续上次发布", "Continue last publish"],
  startAnew: ["重新开始（保留分支 {branch}）", "Start anew (keeps {branch})"],
  sameAsPrompt: ["这是之前发布为 {repo}#{n} 的那篇笔记吗？", "Is this the note that was published as {repo}#{n}?"],
  sameAsUpdate: ["更新原条目", "Update"],
  sameAsNew: ["作为新条目发布", "Publish as a new one"],
  changedNotice: ["笔记或目标刚才已有修改，请核对新方案后再发布。", "The note or destination changed. Check the updated plan before publishing."],
  changedThere: ["上次发布后有人在 GitHub 上修改了该议题，继续将覆盖其正文。", "Somebody changed this issue on GitHub since it was published; continuing will overwrite it."],
  keepProp: ["公开属性 {name}", "Include property {name}"],
  keepFile: ["附带文件 {name}", "Include file {name}"],
  keepNote: ["嵌入笔记 {name}", "Include note {name}"],
  none: ["没有打开的笔记。", "No open note."],
  options: ["设置", "Options"],
  vaultLinksWarn: ["这篇笔记包含 {links}，发布到 GitHub 时将转为纯文字，不会附带指向本地仓库的链接。", "This note contains {links}. They will leave the vault as plain text on GitHub, without vault links."],
  confirm: ["请先勾选“覆盖仓库里已有文件”。", "Confirm replacing the existing file first."],
} as const satisfies Record<string, Words>;

const fileState = {
  nothing: ["新建", "New"], "the same": ["无变化", "Unchanged"], "something else": ["将覆盖已有文件", "Replaces existing"],
} as const;
const banner = (text: Words, tone: "ink" | "warn" = "warn", exits: [] | [Exit] | [Exit, Exit] = []) => h(AlertBar, { text, tone, exits });
const replacing = (plan: PublishPlan) => plan.files.some(f => f.there === "something else");
const fieldOf = (plan: PublishPlan, kind: string) => kind === "property" ? "keep" : kind === "attachment" && plan.as === "pull" ? "along" : kind === "embed" ? "notes" : null;

export function openPublishWindow(ctx: Context, _session: Session, input: OpenInput): boolean {
  const ui = ctx.use(screens);
  const path = input.path ?? ui.note.peek()?.path ?? "";
  if (!path) {
    toast(ui.here, { key: "forge.publish.none", text: words.none });
    return false;
  }

  const end = new AbortController();
  const stay: Stay = ui.stay(end.signal);

  const asState = state<string>(input.as ?? "pull");
  const repoState = state<string>(input.repository ?? "");
  const toState = state<string>(input.to ?? "");
  const intoState = state<string>(input.into ? String(input.into) : "");
  const titleState = state<string>(input.title ?? "");
  const messageState = state<string>(input.message ?? "");
  const narrow = ctx.has(surroundings) && ctx.use(surroundings).form !== "computer";
  const viewMode = state("preview"), raw = state(false), openTaken = state<Opened>(undefined);
  const replaceOk = state<boolean>(false);
  const tickedState = state<Ticked>(input.ticked ?? { keep: [], along: [], notes: [] });
  const ticks = new Map<string, State<boolean>>();
  const tickOf = (field: keyof Ticked, name: string) => ticks.get(`${field}:${name}`)!;
  const syncTicks = (plan: PublishPlan) => {
    for (const { kind, what } of plan.taken) {
      const field = fieldOf(plan, kind);
      if (!field) continue;
      for (const name of what) {
        const key = `${field}:${name}`, tick = ticks.get(key) ?? state(false);
        ticks.set(key, tick);
        tick.value = tickedState.peek()[field].includes(name);
      }
    }
  };
  const planState = state<PublishPlan | null>(null);
  const loading = state<boolean>(true);
  const stepText = state<Words | null>(null);
  const errorText = state<Words | null>(null);

  let hasTicked = !!input.ticked;
  let serial = 0;
  const intoNumber = () => Number(intoState.peek());
  const refreshPlan = async (keepError = false) => {
    const ticket = ++serial;
    loading.value = true;
    if (!keepError) errorText.value = null;
    try {
      const into = intoNumber();
      const result = await stay.call(checkNote, {
        path, as: asState.peek() === "issue" ? "issue" : "pull",
        ...(repoState.peek() && { repository: repoState.peek() }),
        ...(toState.peek() && { to: toState.peek() }),
        ...(into && { into }),
        ...(titleState.peek() && { title: titleState.peek() }),
        ...(messageState.peek() && { message: messageState.peek() }),
        ...(hasTicked && { ticked: tickedState.peek() }),
      }, { signal: end.signal });
      if (ticket !== serial || end.signal.aborted) return;
      const next = result.out;
      if (!hasTicked) tickedState.value = next.ticked;
      syncTicks(next);
      planState.value = next;
      if (!repoState.peek() && next.repository) repoState.value = next.repository;
      if (!toState.peek() && next.files[0]?.to && next.as === "pull") toState.value = next.files[0].to;
      if (!titleState.peek() && next.title) titleState.value = next.title;
      replaceOk.value = !replacing(next);
    } catch {
      if (ticket === serial && !end.signal.aborted) {
        planState.value = null;
        errorText.value = ["无法生成发布方案。", "Could not prepare publish plan."];
      }
    } finally {
      if (ticket === serial && !end.signal.aborted) loading.value = false;
    }
  };

  void refreshPlan();

  const runPublish = async (from: From, resume = true) => {
    const plan = planState.peek();
    if (!plan?.account || !plan.repository || plan.stops.length || loading.peek() || stepText.peek()) return;
    if (!replaceOk.peek()) {
      if (replacing(plan)) errorText.value = words.confirm;
      return;
    }
    errorText.value = null;
    stepText.value = pair(publishSteps.checking);
    try {
      const into = intoNumber();
      const req = {
        account: plan.account,
        file: plan.file,
        path: plan.path,
        as: plan.as,
        repository: plan.repository,
        ticked: plan.ticked,
        ...(plan.as === "pull" && plan.files[0]?.to ? { to: plan.files[0].to } : {}),
        ...(into && { into }),
        title: titleState.peek() || plan.title,
        message: messageState.peek() || plan.message,
        sum: plan.sum,
      };
      if (!resume && plan.left) {
        const row = stay.get(attempts, plan.left.attempt);
        if (row) try { await stay.call(settleAttempt, { attempt: plan.left.attempt }, { expect: row.$.revision }); } catch {}
      }
      const call = stay.call(publishNote, req, {
        key: keyOf(publishNote, req, String(ctx.now())),
        press: ui.pressed(from.event),
      });
      for await (const step of call) {
        const entry = publishSteps[step as keyof typeof publishSteps];
        if (entry) stepText.value = pair(entry);
      }
      const res = await call;
      stepText.value = null;
      toast(ui.here, { key: "forge.publish.done", text: fill(words.published, { repo: plan.repository, n: res.out.number }) });
      void refreshPlan();
    } catch (error) {
      stepText.value = null;
      const code = (error as { code?: string })?.code;
      if (code === "changed") {
        errorText.value = words.changedNotice;
        void refreshPlan(true);
      } else {
        const says = (error as { says?: { zh: string; en: string } })?.says;
        errorText.value = says ? [says.zh, says.en] : ["发布失败。", "Could not publish."];
        if (code === "unsure") void refreshPlan(true);
      }
    }
  };

  let lastChoices = "";
  openDialog(ui.here, ui.host.life, {
    key: `forge.publish:${path}`,
    title: words.title,
    width: "large",
    start: { ok: true },
    onClose: () => end.abort(),
    draw: (): Child => {
      const signature = JSON.stringify([asState.value, repoState.value, toState.value, intoState.value, titleState.value, messageState.value]);
      if (lastChoices && signature !== lastChoices) void refreshPlan();
      lastChoices = signature;
      const plan = planState.value, error = errorText.value, step = stepText.value;
      if (!plan) return error ? banner(error, "warn", [{ label: ["更新方案", "Update plan"], onPress: () => refreshPlan() }]) : h(LoadingState, {});
      const { account, repository, files, stops, sameAs, left, into } = plan;
      const pull = plan.as === "pull", needsReplace = replacing(plan), stop = stops[0];
      const repo = account && repository ? destination(account.host, repository) : "";
      const options = viewMode.value === "options", markdown = narrow ? raw.value : viewMode.value === "markdown";
      const links = plan.taken.find(g => g.kind === "vault-link");
      const choose = (id: string) => {
        intoState.value = id;
        void refreshPlan();
      };
      const status = () => {
        if (step) return banner(step, "ink");
        if (error) return banner(error);
        if (stop) {
          return stops.map(id => {
            const reason = pair(stopText[id]);
            const connect = id === "signed-out" || id === "read-only";
            return h(AlertBar, {
              key: id, tone: "warn", text: reason,
              ...(connect && { body: h(ActionRow, { label: reason, end: h(Button, { label: words.connect, onPress: () => stay.call(openGitHub, {}) }) }) }),
            });
          });
        }
        if (sameAs) return banner(fill(words.sameAsPrompt, { repo, n: sameAs.number }), "ink", [
          { label: words.sameAsUpdate, onPress: () => choose(String(sameAs.number)) },
          { label: words.sameAsNew, onPress: () => choose("") },
        ]);
        if (left) {
          const branch = left.branch ?? "";
          const continueLast = (from: From) => runPublish(from);
          const anew = { label: fill(words.startAnew, { branch }), onPress: (from: From) => runPublish(from, false) };
          return banner(branch ? fill(["上次发布在分支 {branch} 中断。", "Last publish stopped on branch {branch}."], { branch }) : words.resume, "ink",
            left.sameWords ? [{ label: words.resume, onPress: continueLast }, anew] : [anew]);
        }
        return into?.changedThere && banner(words.changedThere);
      };

      const folds: Fold[] = plan.taken.map(({ kind, what }) => {
        const label = taken[kind as Taken];
        const field = fieldOf(plan, kind);
        return {
          id: kind, says: fill(["{label}（{n}）", "{label} ({n})"], { label: label ?? kind, n: what.length }),
          draw: () => what.map(name => {
            if (!field) return sentence(asWritten(name), {}, "side");
            return h(Checkbox, {
              label: fill(field === "keep" ? words.keepProp : field === "along" ? words.keepFile : words.keepNote, { name }),
              checked: tickOf(field, name),
              onChange: next => {
                hasTicked = true;
                const cur = tickedState.peek(), list = cur[field].filter(n => n !== name);
                if (next) list.push(name);
                tickedState.value = { ...cur, [field]: list };
                void refreshPlan();
              },
            });
          }),
        };
      });
      if (files.length) folds.push({
        id: "files", waits: needsReplace,
        says: fill(["{label}（{n}）", "{label} ({n})"], { label: words.files, n: files.length }),
        draw: () => files.map(f => sentence(fill(["{file} · {status}", "{file} · {status}"], {
          file: f.to + " · " + f.bytes + " B", status: fileState[f.there],
        }), {}, "side")),
      });

      const target = { label: words.as, value: asState, options: (["pull", "issue"] as const).map(id => ({ id, label: pair(publishAs[id]) })) };
      const blocked = loading.value || step ? words.checking : needsReplace && !replaceOk.value ? words.confirm : null;
      const confirm = !stop && !!repo;
      return h(SettingSheet, {
        act: confirm && account && h(Button, {
          label: fill(words.publishAs, { repo, login: account.login }), tone: "main", icon: "upload",
          ...(blocked && { blocked }), onPress: (from: From) => runPublish(from),
        }),
      },
      status(),
      h(ActionRow, { label: words.mode, end: narrow ? h(Picker, target) : h(Segmented, target) },
        h(Segmented, { label: words.mode, value: viewMode, options: [
          { id: "preview", label: words.preview },
          narrow ? { id: "options", label: words.options } : { id: "markdown", label: words.markdown },
        ] })),
      narrow && !options && h(Button, { label: markdown ? words.preview : words.markdown, onPress: () => { raw.value = !markdown; } }),
      links && banner(fill(words.vaultLinksWarn, { links: counted(links.what.length, "处指向其他笔记的内部链接", "internal note link", "internal note links") }),
        "warn", [{ label: ["查看清单", "View list"], onPress: () => {
          openTaken.value = "vault-link";
          if (narrow) viewMode.value = "options";
        } }]),
      !options && h(Native, { key: plan.sum + markdown, mount: (el, life) => {
        el.style.maxBlockSize = "min(40vh, 380px)";
        el.style.overflow = "auto";
        const text = plan.text ?? "";
        if (markdown) el.appendChild(el.ownerDocument.createElement("pre")).textContent = text;
        else if (ctx.has(fields)) {
          const handle = ctx.use(fields)(life).show(el, { text, external: true });
          life.own(() => handle.unload());
        } else el.textContent = text;
      } }),
      (!narrow || options) && [
        !!plan.repositories.length && h(Picker, {
          label: words.repository, value: repoState, options: plan.repositories.map(id => ({ id, label: asWritten(id) })),
        }),
        h(PlainField, { label: words.prTitle, value: titleState }),
        pull && [
          h(PlainField, { label: words.path, value: toState }),
          !!plan.pulls.length && h(Picker, { label: words.into, value: intoState, options: [
            { id: "", label: words.newPull }, ...plan.pulls.map(p => ({ id: String(p.number), label: asWritten("#" + p.number + " " + p.title) })),
          ] }),
          h(WritingField, { label: words.prBody, value: messageState }),
        ],
        !!folds.length && h(Disclosure, { label: words.staysHere, folds, place: "forge.publish.taken", open: openTaken }),
      ],
      needsReplace && h(Checkbox, { label: words.replace, checked: replaceOk }),
      confirm && account && sentence(fill(["{dest} · {count} · @{login}", "{dest} · {count} · @{login}"], {
        dest: repo + (into ? "#" + into.number : pull && plan.base ? " · " + plan.base : ""),
        count: counted(files.length, "个文件", "file", "files"), login: account.login,
      }), {}, "side"));
    },
  });
  return true;
}
