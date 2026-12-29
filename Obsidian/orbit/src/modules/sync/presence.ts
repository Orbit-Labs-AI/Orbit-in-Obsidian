import { recordAccess, type MayChange } from "../../contracts/access.ts";
import { madeBy } from "../../shared/held.ts";
import { blocksChanged, noteMoments } from "../../contracts/docmodel.ts";
import { pagePrivacy } from "../../contracts/document.ts";
import type { Guard } from "../../contracts/guard.ts";
import { identityChanged, identityReads } from "../../contracts/identity.ts";
import { editing, markEditing, syncPresence } from "../../contracts/sync.ts";
import { digest, Refusal, type Context, type Look, type Of, type Stay, type Tx } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";
import { shorten } from "../../shared/old.ts";
import { watchPoint } from "../../shared/points.ts";
import { Button, fill, h, screens, state, type Words } from "../../ui/index.ts";

const key = (device: string, agent: string) => digest(JSON.stringify([device, agent]));
export const mayChangeEditing: MayChange<typeof editing> = (change, by) => {
  const agent = change.is === "create" ? change.set.agent : change.before.agent;
  if (agent === undefined || change.key !== key(by.device, agent) || by.agent && agent !== by.agent.id) return recordAccess(false);
  if (change.is === "create") return recordAccess(true);
  const { made } = change.before.$;
  return recordAccess(madeBy(made, by) && made.device === by.device
    && (change.is !== "change" || change.field !== "agent" || change.new === change.before.agent));
};

const lifetime = 180_000;
type Editor = Of<typeof syncPresence.output>["people"][number];
type Pending = { section: string; agent: string; at: number };

export function editingWords(people: readonly Editor[]): Words | null {
  const [one] = people;
  if (!one) return null;
  if (people.length > 1) return fill(["{n} 人正在编辑", "{n} people are editing"], { n: people.length });
  const who: Words = [one.name.zh, one.name.en];
  if (one.otherDevice && !one.agent) return one.section
    ? fill(["你正在另一台设备上编辑“{section}”", "You are editing “{section}” on another device"], { section: one.section })
    : ["你正在另一台设备上编辑", "You are editing on another device"];
  return one.section
    ? fill(["{who} 正在编辑“{section}”", "{who} is editing “{section}”"], { who, section: one.section })
    : fill(["{who} 正在编辑", "{who} is editing"], { who });
}

export function editingPresence(context: Context, guard: () => Guard | null) {
  const solo = context.workspace.kind === "solo", changed = state(0);
  const identity = watchPoint(context, identityReads, refresh);
  const moments = watchPoint(context, noteMoments);
  const pending = new Map<string, Pending>();
  const ui = context.has(screens) ? context.use(screens) : null;
  const visible = (path: string) => /\.md$/i.test(path) && pagePrivacy(context.workspace, path, guard() ?? undefined) === "shared";
  function refresh() { changed.value = changed.peek() + 1; }
  function expire() {
    context.work.forget("editing");
    let next = Infinity;
    for (const row of context.all(editing)) {
      if (!row.edited) continue;
      const end = Date.parse(row.edited) + lifetime;
      if (end > context.now()) next = Math.min(next, end);
    }
    if (Number.isFinite(next)) context.work.at(new Date(next).toISOString(), "editing", expire);
    refresh();
  }
  context.defer(context.live(editing, {}, expire));
  context.hear(identityChanged, refresh);
  context.hear(blocksChanged, async ({ path, changes, origin }, caller) => {
    const agent = origin.is === "orbit" && origin.by.person === context.me ? origin.by.agent?.id : undefined;
    if (origin.is !== "typed" && !agent || !visible(path) || !changes.length) return;
    const first = changes[0]!;
    const offset = first.is === "removed" ? first.was.from : first.now.from;
    const sample: Pending = { section: "", agent: agent ?? "", at: context.now() };
    pending.set(path, sample);
    try {
      await moments.ready;
      const current = await moments.now?.read({ file: path }, caller);
      if (pending.get(path) !== sample || !visible(path)) return;
      const section = current?.headings.findLast(h => h.from <= offset && h.to >= offset);
      sample.section = shorten(section?.title ?? "", 160);
      await caller.call(markEditing, { path });
    } catch (error) {
      if (!(error instanceof Refusal && ["missing", "forbidden", "private", "off", "over"].includes(error.reason))) throw error;
    } finally {
      if (pending.get(path) === sample) pending.delete(path);
    }
  });

  function recent(path: string, eye: Look) {
    if (!visible(path)) return [];
    const note = digest(path), now = context.now(), people: Editor[] = [];
    for (const row of eye.all(editing)) {
      const stamp = row.$.last, { by, device } = stamp;
      if (row.note !== note || !row.edited || row.$.open.length || !by || !device || !stamp.at || row.writer !== key(device, row.agent)) continue;
      const at = Math.min(Date.parse(row.edited), Date.parse(stamp.at));
      if (at > now || now - at >= lifetime || device === context.device && !row.agent) continue;
      const mine = by.person === context.me || identity.now?.mine().includes(by.person) === true;
      if (solo && !mine) continue;
      const author = nameAuthor({ by: { person: by.person, ...(row.agent && { agent: { id: row.agent } }) }, device }, {
        me: context.me, workspace: context.workspace.kind, device: context.device, identity: identity.now, nameOf: id => context.nameOf(id),
      });
      const [zh, en] = authorLabel(author);
      people.push({ name: { zh, en }, section: row.section, otherDevice: mine && device !== context.device, agent: !!row.agent, at: row.edited });
    }
    return people.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
  }

  if (ui?.noteTop) context.defer(ui.noteTop(path => () => {
    changed.value;
    const people = recent(path.value, context), label = editingWords(people);
    return label ? h(Button, { icon: "pencil", label, tone: "quiet", onPress: () => ui.notes.show(path.peek()) }) : null;
  }));
  return {
    status(stay: Stay, show: (state: { words: string }) => void) {
      if (!ui) { show({ words: "" }); return; }
      const end = ui.host.life.effect(() => {
        changed.value;
        const path = ui.note.value?.path;
        const words = path && editingWords(recent(path, stay));
        show({ words: words ? stay.say({ zh: words[0], en: words[1] }) : "" });
      });
      stay.leaving(end);
    },
    operations: {
      markEditing(tx: Tx, { path }: Of<typeof markEditing.input>) {
        const sample = pending.get(path);
        if (!sample || !visible(path) || tx.by.person !== context.me || context.now() - sample.at >= lifetime) return;
        const writer = key(context.device, sample.agent), previous = tx.get(editing, writer), note = digest(path);
        if (previous && (previous.$.made.device !== context.device || previous.$.made.by?.person !== context.me)) return;
        const next = { note, section: sample.section, agent: sample.agent, edited: new Date(sample.at).toISOString() };
        if (!previous) tx.create(editing, next, { key: writer, private: solo });
        else if (previous.note !== note || previous.section !== sample.section || !previous.edited || sample.at - Date.parse(previous.edited) >= 15_000) {
          tx.change(editing, writer, next);
        }
      },
      syncPresence({ path }: Of<typeof syncPresence.input>, eye: Look) { return { people: recent(path, eye) }; },
    },
  };
}
