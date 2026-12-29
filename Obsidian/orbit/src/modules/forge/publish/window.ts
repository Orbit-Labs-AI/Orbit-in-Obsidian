import { attempts, settleAttempt } from "../../../contracts/forge-act.ts";
import { checkNote, openPublish, publishAs, publishNote, publishSteps, stops as stopText, type PublishPlan, type Stop, type Ticked } from "../../../contracts/forge-publish.ts";
import { openGitHub } from "../../../contracts/forge.ts";
import type { Context, Of, Stay } from "../../../kernel/index.ts";
import { taken, type Taken } from "../../../shared/outgoing.ts";
import {
  AlertBar, Button, Checkbox, Disclosure, LoadingState, Native, Picker, PlainField, Segmented, TextField,
  asWritten, counted, fill, h, openDialog, screens, sentence, state, toast, type Child, type Exit, type From, type Words,
} from "../../../ui/index.ts";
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
  refresh: ["更新方案", "Update plan"],
  vaultLinksWarn: ["包含 {links}，发布到 GitHub 时将改为纯文字。", "{links} will be published as plain text on GitHub."],
} as const satisfies Record<string, Words>;

const pairOf = (n: { readonly zh: string; readonly en: string }): Words => [n.zh, n.en];

function toggle(list: readonly string[], item: string, on: boolean): string[] {
  const next = list.filter(x => x !== item);
  if (on) next.push(item);
  return next;
}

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
  const viewMode = state<string>("preview");
  const replaceOk = state<boolean>(false);
  const tickedState = state<Ticked>({
    keep: [...(input.ticked?.keep ?? [])],
    along: [...(input.ticked?.along ?? [])],
    notes: [...(input.ticked?.notes ?? [])],
  });
  const planState = state<PublishPlan | null>(null);
  const loading = state<boolean>(true);
  const stepText = state<Words | null>(null);
  const errorText = state<Words | null>(null);
  const forceNew = state<boolean>(false);
  const useResume = state<boolean>(true);

  let hasTicked = !!input.ticked;
  let serial = 0;
  const refreshPlan = async (keepError = false) => {
    const ticket = ++serial;
    loading.value = true;
    if (!keepError) errorText.value = null;
    try {
      const intoNum = !forceNew.peek() && intoState.peek() ? Number(intoState.peek()) : undefined;
      const targetAs = asState.peek() === "issue" ? "issue" as const : "pull" as const;
      const result = await stay.call(checkNote, {
        path,
        as: targetAs,
        ...(repoState.peek() ? { repository: repoState.peek() } : {}),
        ...(toState.peek() ? { to: toState.peek() } : {}),
        ...(intoNum && Number.isSafeInteger(intoNum) && intoNum > 0 ? { into: intoNum } : {}),
        ...(titleState.peek() ? { title: titleState.peek() } : {}),
        ...(messageState.peek() ? { message: messageState.peek() } : {}),
        ...(hasTicked ? { ticked: tickedState.peek() } : {}),
      }, { signal: end.signal });
      if (ticket !== serial || end.signal.aborted) return;
      const next = result.out;
      planState.value = next;
      if (!hasTicked) tickedState.value = next.ticked;
      if (!repoState.peek() && next.repository) repoState.value = next.repository;
      if (!toState.peek() && next.files[0]?.to && next.as === "pull") toState.value = next.files[0].to;
      if (!titleState.peek() && next.title) titleState.value = next.title;
      replaceOk.value = !next.files.some(f => f.there === "something else");
    } catch {
      if (ticket === serial && !end.signal.aborted) errorText.value = ["无法生成发布方案。", "Could not prepare publish plan."];
    } finally {
      if (ticket === serial && !end.signal.aborted) loading.value = false;
    }
  };

  void refreshPlan();

  const stopExits = (stop: Stop): readonly [Exit] | undefined =>
    stop === "signed-out" || stop === "read-only"
      ? [{ label: words.connect, onPress: () => { void stay.call(openGitHub, {}); } }]
      : undefined;

  const runPublish = async (from: From) => {
    const plan = planState.peek();
    if (!plan || !plan.account || !plan.repository || plan.stops.length > 0) return;
    errorText.value = null;
    stepText.value = pairOf(publishSteps.checking);
    try {
      const intoNum = !forceNew.peek() && intoState.peek() ? Number(intoState.peek()) : undefined;
      const req = {
        account: plan.account,
        file: plan.file,
        path: plan.path,
        as: plan.as,
        repository: plan.repository,
        ticked: plan.ticked,
        ...(plan.as === "pull" && plan.files[0]?.to ? { to: plan.files[0].to } : {}),
        ...(intoNum && Number.isSafeInteger(intoNum) && intoNum > 0 ? { into: intoNum } : {}),
        title: plan.title,
        message: plan.message,
        sum: plan.sum,
      };
      if (!useResume.peek() && plan.left) {
        const row = stay.get(attempts, plan.left.attempt);
        if (row) try { await stay.call(settleAttempt, { attempt: plan.left.attempt }, { expect: row.$.revision }); } catch {}
      }
      const call = stay.call(publishNote, req, {
        key: keyOf(publishNote, req, String(ctx.now())),
        press: ui.pressed(from.event),
      });
      for await (const step of call) {
        const entry = publishSteps[step as keyof typeof publishSteps];
        if (entry) stepText.value = pairOf(entry);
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
      if (lastChoices && signature !== lastChoices) {
        lastChoices = signature;
        void refreshPlan();
      } else if (!lastChoices) {
        lastChoices = signature;
      }

      const plan = planState.value;
      const busy = loading.value || stepText.value !== null;
      const needsReplace = !!plan && plan.files.some(f => f.there === "something else");
      const canPublish = !!plan && !busy && plan.stops.length === 0 && !!plan.account && !!plan.repository && (!needsReplace || replaceOk.value);

      const takenFolds = (plan?.taken ?? []).map(group => {
        const label = taken[group.kind as Taken];
        const title: Words = label ? [`${label.zh}（${group.what.length}）`, `${label.en} (${group.what.length})`] : asWritten(`${group.kind} (${group.what.length})`);
        const tickable = group.kind === "property" || (group.kind === "attachment" && plan?.as === "pull") || group.kind === "embed";
        return {
          id: group.kind,
          says: title,
          draw: (): Child => group.what.map(item => {
            if (!tickable) return sentence(asWritten(item), {}, "side");
            const cur = tickedState.value;
            const field = group.kind === "property" ? "keep" : group.kind === "attachment" ? "along" : "notes";
            const checked = state(cur[field].includes(item));
            const labelWord = group.kind === "property" ? fill(words.keepProp, { name: item })
              : group.kind === "attachment" ? fill(words.keepFile, { name: item })
                : fill(words.keepNote, { name: item });
            return h(Checkbox, {
              label: labelWord,
              checked,
              onChange: next => {
                hasTicked = true;
                tickedState.value = { ...tickedState.peek(), [field]: toggle(tickedState.peek()[field], item, next) };
                void refreshPlan();
              },
            });
          }),
        };
      });

      const leftExits: readonly [Exit] | readonly [Exit, Exit] | undefined = plan?.left
        ? (plan.left.sameWords
          ? [
            { label: words.resume, onPress: () => { useResume.value = true; } },
            { label: fill(words.startAnew, { branch: plan.left.branch ?? "" }), onPress: () => { useResume.value = false; } },
          ] as const
          : [{ label: fill(words.startAnew, { branch: plan.left.branch ?? "" }), onPress: () => { useResume.value = false; } }] as const)
        : undefined;

      return [
        ...(plan?.stops ?? []).map(s => {
          const exits = stopExits(s);
          return h(AlertBar, { text: pairOf(stopText[s]), tone: "warn", ...(exits ? { exits } : {}) });
        }),
        errorText.value && h(AlertBar, { text: errorText.value, tone: "warn" }),
        stepText.value && h(AlertBar, { text: stepText.value, tone: "ink" }),
        plan?.into?.changedThere && h(AlertBar, { text: words.changedThere, tone: "warn" }),
        plan?.sameAs && h(AlertBar, {
          text: fill(words.sameAsPrompt, { repo: plan.repository ?? "", n: plan.sameAs.number }),
          tone: "ink",
          exits: [
            { label: words.sameAsUpdate, onPress: () => { forceNew.value = false; intoState.value = String(plan.sameAs!.number); void refreshPlan(); } },
            { label: words.sameAsNew, onPress: () => { forceNew.value = true; intoState.value = ""; void refreshPlan(); } },
          ] as const,
        }),
        plan?.left && leftExits && h(AlertBar, {
          text: plan.left.branch ? fill(words.startAnew, { branch: plan.left.branch }) : words.resume,
          tone: "ink",
          exits: leftExits,
        }),
        loading.value && !plan ? h(LoadingState, {}) : plan && [
          h(Segmented, {
            label: words.mode,
            value: viewMode,
            options: [{ id: "preview", label: words.preview }, { id: "markdown", label: words.markdown }],
          }),
          h(Native, {
            mount: (element, life) => {
              life.effect(() => {
                const raw = viewMode.value === "markdown";
                element.replaceChildren();
                const node = element.ownerDocument.createElement(raw ? "pre" : "div");
                node.innerText = planState.value?.text ?? "";
                element.append(node);
              });
            },
          }),
          h(Segmented, {
            label: words.as,
            value: asState,
            options: [{ id: "pull", label: pairOf(publishAs.pull) }, { id: "issue", label: pairOf(publishAs.issue) }],
          }),
          plan.repositories.length > 0 && h(Picker, {
            label: words.repository,
            value: repoState,
            options: plan.repositories.map(r => ({ id: r, label: asWritten(r) })),
          }),
          plan.as === "pull" && h(PlainField, { label: words.path, value: toState }),
          plan.as === "pull" && plan.pulls.length > 0 && h(Picker, {
            label: words.into,
            value: intoState,
            options: [
              { id: "", label: words.newPull },
              ...plan.pulls.map(p => ({ id: String(p.number), label: asWritten(`#${p.number} ${p.title}`) })),
            ],
          }),
          h(PlainField, { label: words.prTitle, value: titleState }),
          plan.as === "pull" && h(TextField, { label: words.prBody, value: messageState }),
          ...plan.files.map(f => sentence(asWritten(`${f.to} · ${f.bytes} B · ${f.there}`), {}, "side")),
          needsReplace && h(Checkbox, { label: words.replace, checked: replaceOk }),
          (() => {
            const links = plan.taken.find(group => group.kind === "vault-link");
            return links ? h(AlertBar, { text: fill(words.vaultLinksWarn, { links: counted(links.what.length, "处指向其他笔记的内部链接", "internal note link", "internal note links") }), tone: "warn" }) : null;
          })(),
          takenFolds.length > 0 && h(Disclosure, { label: words.staysHere, folds: takenFolds, place: "forge.publish.taken" }),
          plan.stops.length === 0 && !!plan.account && !!plan.repository && h(Button, {
            label: fill(words.publishAs, { repo: plan.repository, login: plan.account.login }),
            tone: "main",
            icon: "upload",
            ...(canPublish ? {} : { blocked: words.checking }),
            onPress: runPublish,
          }),
        ],
      ];
    },
  });
  return true;
}
