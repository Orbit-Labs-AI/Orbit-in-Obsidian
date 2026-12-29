import type { AnswerShown } from "../../../contracts/agent.ts";
import { getSources } from "../../../contracts/alphaino.ts";
import { passages, type AnchorKey } from "../../../contracts/anchor.ts";
import { openItem } from "../../../contracts/detail.ts";
import { fileRegister, getFile, type FileKey, type FileRegister } from "../../../contracts/document.ts";
import { filesChanged, type Context, type Draw, type Item, type Key, type Of, type Screen, type Stay } from "../../../kernel/index.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { find, read, spanOf, type Place } from "../../../shared/markdown/place.ts";
import { FileText } from "../../../shared/markdown/text.ts";
import {
  Disclosure, fill, h, ItemLink, mount, screens as screenService, sentence, state,
  type Child, type Screens, type Surface, type Words,
} from "../../../ui/index.ts";

export type GetSourcesOut = Of<NonNullable<typeof getSources["output"]>>;
export type CheckedSource = GetSourcesOut["sources"][number];

const words = {
  changed: ["读过之后改过", "Changed since it was read"],
  gone: ["已经不在了", "No longer there"],
  notHere: ["还没有同步到这台设备", "Not on this device yet"],
  forbidden: ["一处来源你现在不能查看", "One source that you may not see now"],
  left: ["另有 {n} 处未能读取。", "{n} other parts could not be read."],
  leftOne: ["另有 1 处未能读取。", "1 other part could not be read."],
  earlier: ["更早的 {n} 条对话没有交给模型。", "{n} earlier entries were not given to the model."],
  earlierOne: ["更早的 1 条对话没有交给模型。", "1 earlier entry was not given to the model."],
  omittedTitle: ["回答的依据", "What was read"],
  rowChanged: ["{item} · 读过之后改过", "{item} · Changed since it was read"],
  rowGone: ["{item} · 已经不在了", "{item} · No longer there"],
  rowNotHere: ["{item} · 还没有同步到这台设备", "{item} · Not on this device yet"],
  rowPlain: ["{item}", "{item}"],
} as const satisfies Record<string, Words>;

const isNoteAddress = (address: string | null): boolean =>
  address !== null && (address.startsWith("file:") || address.startsWith("anchor:"));

export function summaryOf(sources: readonly CheckedSource[]): Words | null {
  const n = sources.length;
  if (!n) return null;
  const allNotes = sources.every(one => isNoteAddress(one.address));
  const base: Words = allNotes
    ? n === 1 ? ["读了 1 篇笔记", "Read 1 note"] : [`读了 ${n} 篇笔记`, `Read ${n} notes`]
    : n === 1 ? ["读了 1 处来源", "Read 1 source"] : [`读了 ${n} 处来源`, `Read ${n} sources`];

  let changed = 0, gone = 0, notHere = 0, denied = 0;
  for (const one of sources) {
    if (one.state === "changed") changed++;
    else if (one.state === "gone") gone++;
    else if (one.state === "not-here") notHere++;
    else if (one.state === "not-allowed") denied++;
  }
  const clauses: Words[] = [];
  if (changed) {
    clauses.push(changed === 1
      ? ["1 处已修改", "1 has changed since"]
      : [`${changed} 处已修改`, `${changed} have changed since`]);
  }
  if (gone) {
    clauses.push(gone === 1
      ? ["1 处已不在", "1 is no longer there"]
      : [`${gone} 处已不在`, `${gone} are no longer there`]);
  }
  if (notHere) {
    clauses.push(notHere === 1
      ? ["1 处未同步到这台设备", "1 is not on this device yet"]
      : [`${notHere} 处未同步到这台设备`, `${notHere} are not on this device yet`]);
  }
  if (denied) {
    clauses.push(denied === 1
      ? ["1 处无法查看", "1 cannot be viewed now"]
      : [`${denied} 处无法查看`, `${denied} cannot be viewed now`]);
  }
  if (!clauses.length) return base;
  return [
    `${base[0]}，其中 ${clauses.map(one => one[0]).join("、")}`,
    `${base[1]}, ${clauses.map(one => one[1]).join(", ")}`,
  ];
}

const linkKindOf = (address: string | null): "note" | "task" | "message" => {
  if (address?.startsWith("task:")) return "task";
  if (address?.startsWith("thread:") || address?.startsWith("comment:")) return "message";
  return "note";
};

async function openSource(
  address: string,
  stay: Stay,
  ui: Screens | null,
  register: () => Promise<FileRegister | undefined>,
): Promise<void> {
  if (address.startsWith("file:")) {
    if (!ui) return;
    const written = read(address as Place);
    const file = (written?.file ?? address) as FileKey;
    const reg = await register();
    const about = reg?.about(file, stay);
    let path = about?.is === "here" ? about.path : null;
    if (!path) {
      const { out } = await stay.call(getFile, { file });
      if (out.is === "here") path = out.path;
    }
    if (!path) return;
    if (written?.first) {
      const raw = await ui.notes.text(path);
      if (raw !== null) {
        const text = new FileText(raw).text;
        const tree = parse(text);
        const found = find(tree, address as Place);
        const span = found.state === "same" || found.state === "changed" ? spanOf(tree, found.at) : undefined;
        await ui.notes.show(path, span, span ? now => new FileText(now).text === text : undefined);
        return;
      }
    }
    await ui.notes.show(path);
    return;
  }
  if (address.startsWith("anchor:")) {
    if (!ui) return;
    const row = stay.get(passages, address as AnchorKey);
    const file = row?.file;
    if (!file) return;
    const { out } = await stay.call(getFile, { file });
    if (out.is !== "here") return;
    const evidence = row.chosen ?? row.read;
    const raw = evidence ? await ui.notes.text(out.path) : null;
    const text = raw !== null ? new FileText(raw).text : null;
    const tree = text !== null ? parse(text) : null;
    const found = tree && evidence ? find(tree, evidence.place as Place) : null;
    const span = tree && found && (found.state === "same" || found.state === "changed") ? spanOf(tree, found.at) : undefined;
    await ui.notes.show(out.path, span, span && text !== null ? now => new FileText(now).text === text : undefined);
    return;
  }
  await stay.call(openItem, { item: address as Key });
}

export function drawSources(context: Context): { readonly draw: Draw } {
  let registers: readonly Item<Record<never, never>, FileRegister>[] = [];
  const regReady = new Promise<void>(resolve => {
    context.defer(context.items(fileRegister, items => { registers = items; resolve(); }));
  });
  const getRegister = async (): Promise<FileRegister | undefined> => {
    await regReady;
    const [one] = registers;
    return one ? one.code ?? one.load() : undefined;
  };

  const draw: Draw = (screen, stay) => {
    const ui = context.has(screenService) ? context.use(screenService) : null;
    const setup = (surface: Surface<Screen, Stay>) => {
      const { request } = screen.input as AnswerShown;
      const tick = state(0);
      stay.on(filesChanged, () => { tick.value += 1; });
      const answer = surface.answer<GetSourcesOut>(getSources, () => {
        void tick.value;
        return { request };
      });

      const drawRow = (source: CheckedSource, index: number): Child => {
        if (source.state === "not-allowed") {
          return sentence(words.forbidden, {}, "side");
        }
        const title = source.title ?? source.address ?? "";
        const address = source.address;
        const missing = source.state === "gone" ? words.gone : source.state === "not-here" ? words.notHere : undefined;
        const link = h(ItemLink, {
          key: `src-${source.n}-${index}`,
          title,
          to: linkKindOf(address),
          hang: true,
          ...(missing ? { missing } : {}),
          onOpen: () => {
            if (!address || missing) return;
            void openSource(address, stay, ui, getRegister).catch(error => { surface.ground.host.report(error, surface.ground); });
          },
        });
        if (source.state === "changed") return sentence(words.rowChanged, { item: link }, "side");
        if (source.state === "gone") return sentence(words.rowGone, { item: link }, "side");
        if (source.state === "not-here") return sentence(words.rowNotHere, { item: link }, "side");
        return sentence(words.rowPlain, { item: link });
      };

      return () => {
        const data = answer.value.value;
        if (!data || (!data.sources.length && !data.left && !data.earlier)) return null;
        const title = summaryOf(data.sources) ?? words.omittedTitle;
        return h(Disclosure, {
          label: title, place: `alphaino.sources.${request}`,
          folds: [{ id: "sources", says: title, draw: () => [
            data.sources.map(drawRow),
            data.left > 0 && sentence(data.left === 1 ? words.leftOne : fill(words.left, { n: data.left }), {}, "side"),
            data.earlier > 0 && sentence(data.earlier === 1 ? words.earlierOne : fill(words.earlier, { n: data.earlier }), {}, "side"),
          ] }],
        });
      };
    };

    if (ui) mount(ui.host, screen, stay, setup);
    else mount(screen, stay, setup);
  };

  return { draw };
}
