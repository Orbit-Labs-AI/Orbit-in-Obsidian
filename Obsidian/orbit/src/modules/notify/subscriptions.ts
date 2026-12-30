import { decisions } from "../../contracts/decision.ts";
import { openItem } from "../../contracts/detail.ts";
import { fileRegister, registerChanged, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { subscriptionsDialog, type notifyModule } from "../../contracts/notify.ts";
import { projects } from "../../contracts/project.ts";
import { tasks } from "../../contracts/task.ts";
import { ownSubscription, setSubscription, subscriptionKey, subscriptionSubject, subscriptions, topic, trackSubscriptions, type SubscriptionSubject } from "../../contracts/subscriptions.ts";
import { filesChanged, Refusal, type Context, type Draw, type FileChange, type Implementation, type Lines, type Rec, type Stay, type Tx } from "../../kernel/index.ts";
import { ActionRow, asWritten, Button, EmptyState, h, ItemLink, mount, pair, screens, SettingSection, state } from "../../ui/index.ts";

type Choice = NonNullable<Rec<typeof subscriptions>["choice"]>;
type Target = SubscriptionSubject["input"] | { readonly file: FileKey };

function save(tx: Tx, target: Target, choose: (before: Choice | undefined) => Choice) {
  const id = topic(target);
  if (!id) throw new Refusal("missing", setSubscription.refuses.missing);
  const key = subscriptionKey(tx.by.person, id), before = tx.get(subscriptions, key);
  if (before && !ownSubscription(before, tx.by.person)) throw new Refusal("missing", setSubscription.refuses.missing);
  const choice = choose(before?.choice ?? undefined);
  if (before) tx.change(subscriptions, key, { choice });
  else tx.create(subscriptions, { choice, ...target }, { key, private: true });
}

function movedPath(path: string, changes: readonly FileChange[]) {
  for (const change of changes) {
    for (const { from, to, folder } of change.moved) {
      if (path === from || folder && path.startsWith(from + "/")) path = to + path.slice(from.length);
    }
    if (change.files.some(file => file.is === "deleted" && file.path === path)) return;
  }
  return path;
}

export function choices(context: Context, register: () => FileRegister | undefined):
  Pick<Implementation<typeof notifyModule>["operations"], "setSubscription" | "trackSubscriptions"> {
  // A private choice must not register a shared file. Carry paths only until the document module supplies a lasting key.
  let waiting: FileChange[] = [], applying: readonly FileChange[] | undefined, paths: string[] = [];
  const track = (change?: FileChange) => {
    if (!paths.length || !change && !paths.some(path => register()?.keyOf(path, context))) return;
    if (change) waiting.push(change);
    context.work.once("track-notes", "now", async caller => {
      applying = waiting;
      waiting = [];
      try { await caller.call(trackSubscriptions, {}); }
      finally { applying = undefined; }
    });
  };
  if (context.workspace.kind === "team") {
    context.defer(context.live(subscriptions, {}, rows => {
      paths = rows.flatMap(row => row.path && row.choice && ownSubscription(row, context.me) ? [row.path] : []);
      track();
    }));
    context.hear(filesChanged, change => {
      if (paths.length && (change.moved.length || change.files.some(file => file.is === "deleted"))) track(change);
    });
    context.hear(registerChanged, () => track());
  }
  return {
    setSubscription(tx, input) {
      const subject = subscriptionSubject(tx.visible, input, register());
      if (!subject || input.item && input.path !== undefined) throw new Refusal("missing", setSubscription.refuses.missing);
      save(tx, subject.file ? { file: subject.file } : subject.input, before => ({
        mode: before?.mode === input.mode ? "normal" : input.mode, since: tx.now,
      }));
    },
    trackSubscriptions(tx) {
      if (!applying || tx.via !== "automatic" || tx.by.agent || tx.by.person !== context.me) throw new Refusal("not-allowed", trackSubscriptions.name);
      const moves: { target: Target; choice: Choice }[] = [];
      for (const row of tx.all(subscriptions)) {
        if (!row.path || !row.choice || !ownSubscription(row, tx.by.person)) continue;
        const path = movedPath(row.path, applying), file = path && register()?.keyOf(path, tx.visible);
        if (!file && path === row.path) continue;
        tx.change(subscriptions, row.key, { choice: null });
        if (path && topic({ path })) moves.push({ target: file ? { file } : { path }, choice: row.choice });
      }
      for (const { target, choice } of moves) save(tx, target, before => before && before.since > choice.since ? before : choice);
    },
  };
}

type List = { follow: SubscriptionSubject[]; mute: SubscriptionSubject[] };

function watch(stay: Stay, show: (items: List) => void) {
  let files: FileRegister | undefined;
  const read = () => {
    const items: List = { follow: [], mute: [] };
    for (const row of stay.all(subscriptions)) {
      const mode = row.choice?.mode;
      if (!mode || mode === "normal" || !ownSubscription(row, stay.me)) continue;
      const value = subscriptionSubject(stay, row, files);
      if (value) items[mode].push(value);
    }
    show(items);
  };
  let targets: (() => void)[] = [];
  const stop = [
    stay.items(fileRegister, all => { files = all[0]?.code; read(); }),
    stay.live(subscriptions, {}, rows => {
      for (const stop of targets) stop();
      targets = [];
      const keys = new Set<string>(rows.flatMap(row => row.item && row.choice && row.choice.mode !== "normal" && ownSubscription(row, stay.me) ? [row.item] : []));
      const where = (row: { readonly key: string }) => keys.has(row.key);
      const kinds = new Set([...keys].map(key => key.split(":", 1)[0]));
      if (kinds.has("task")) targets.push(stay.live(tasks, { where }, read));
      if (kinds.has("project")) targets.push(stay.live(projects, { where }, read));
      if (kinds.has("decision")) targets.push(stay.live(decisions, { where }, read));
      read();
    }), stay.rights(read),
  ];
  stay.on(registerChanged, read);
  stay.on(filesChanged, change => { if (change.moved.length || change.files.some(file => file.is !== "changed")) read(); });
  return () => { for (const end of [...stop, ...targets]) end(); };
}

export const following: Lines = (stay, show) => watch(stay, items => {
  const follow = items.follow.length, mute = items.mute.length;
  show([{
    kind: "row", id: "notify.following", name: subscriptionsDialog.name,
    what: {
      zh: "在笔记、任务、项目或决策的菜单里选择。关注与静音仅在此设备上生效，直接问你的事不受静音影响。",
      en: "Choose Follow or Mute in the menu of a note, task, project or decision. Your choices apply on this device only. Direct requests still arrive.",
    },
    ...follow + mute > 0 && { control: {
      words: { zh: `关注 ${follow} · 静音 ${mute}`, en: `Following ${follow} · Muted ${mute}` },
      act: { opens: subscriptionsDialog, name: subscriptionsDialog.name },
    } },
  }]);
});

export const followed = (context: Context): Draw => (screen, stay) => {
  mount(screen, stay, ({ title, life }) => {
    title(pair(subscriptionsDialog.name));
    const items = state<List>({ follow: [], mute: [] });
    life.own(watch(stay, next => { items.value = next; }));
    const section = (mode: keyof List) => {
      const rows = items.value[mode], follow = mode === "follow";
      return rows.length > 0 && h(SettingSection, { title: follow ? ["关注", "Following"] : ["静音", "Muted"] },
        ...rows.map(({ input, kind, title }) => h(ActionRow, { key: topic(input)!, label: asWritten(title),
          end: h(Button, { label: follow ? ["取消关注", "Unfollow"] : ["取消静音", "Unmute"], onPress: ({ event }) =>
            stay.call(setSubscription, { ...input, mode: "normal" }, { press: screen.pressed(event) }) }),
        }, h(ItemLink, { to: kind, title, hang: true, onOpen: async beside => {
          if (input.item) await stay.call(openItem, { item: input.item, beside });
          else await context.use(screens).notes.show(input.path!, undefined, { fresh: beside });
        } }))));
    };
    return () => !items.value.follow.length && !items.value.mute.length
      ? h(EmptyState, { reason: ["没有关注或静音的条目", "No followed or muted items"] })
      : [section("follow"), section("mute")];
  });
};
