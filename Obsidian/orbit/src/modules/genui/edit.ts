import type { BlockTarget } from "../../contracts/component.ts";
import { getBlocks, patchNote } from "../../contracts/docmodel.ts";
import { archivedPath } from "../../contracts/document.ts";
import { Refusal, type Draw, type Stay } from "../../kernel/index.ts";
import { linesOf, read, type Knows } from "../../shared/block/read.ts";
import { quoted } from "../../shared/block/values.ts";
import { repaired } from "../../shared/block/write.ts";
import { Advanced, Button, h, mount, pair, Segmented, state, TextField, toast, WritingField, type Child, type Words } from "../../ui/index.ts";

export function revise(source: string, knows: Knows, title: string, changed: Readonly<Record<string, string>>) {
  const before = read(source, knows);
  const kind = before.kind;
  if (!kind) return { error: before.findings[0]!.says };
  const lines: { line: number; to: string | null }[] = [];
  const add: string[] = [];
  if (title !== before.title) lines.push({ line: before.at[kind.name]!.line, to: `${kind.name}: ${quoted(title)}` });
  for (const [name, line] of Object.entries(linesOf(kind, knows.workspace))) {
    const raw = changed[name];
    if (raw === undefined) continue;
    const value = raw.trim() ? line.takes.read(raw) : null;
    if (value && "wrong" in value) return { error: value.wrong };
    const to = value ? `${name}: ${line.takes.write(value.value)}` : null;
    const at = before.at[name];
    if (at) lines.push({ line: at.line, to });
    else if (to) add.push(to);
  }
  const text = [repaired(source, [{ lines }]), ...add].join("\n");
  const result = read(text, knows);
  const error = result.findings.find(f => f.level === "wrong" || f.level === "skipped");
  return error ? { error: error.says } : { text };
}

export function editor(knows: () => Promise<Knows>, undo: () => Stay): Draw {
  return async (screen, stay) => {
    const host = screen.host, target = screen.input as BlockTarget;
    if (!host || !target?.at || archivedPath(target.file)) return screen.close();
    const active = await knows();
    if (screen.signal.aborted) return;
    const block = read(target.text, active);
    if (!block.kind) return screen.close();
    const title = state(block.title);
    const fields = Object.entries(linesOf(block.kind, active.workspace)).map(([id, line]) => {
      const initial = Object.hasOwn(block.values, id) ? line.takes.write(block.values[id]) : "";
      return { id, line, initial, value: state(initial) };
    });
    const warn = (text: Words) => toast(host.home, { text, tone: "warn" });
    const save = async () => {
      const changed = Object.fromEntries(fields.filter(f => f.value.value !== f.initial).map(f => [f.id, f.value.value]));
      const next = revise(target.text, active, title.value, changed);
      if (next.error) return warn(pair(next.error));
      if (next.text === target.text) return screen.close();
      const { at, file } = target;
      try {
        const { out: doc } = await stay.call(getBlocks, { file, at });
        const found = doc.blocks.find(one => one.at === at && one.kind === "code");
        const lines = found?.text.split(/\r?\n/);
        if (doc.version.split("~")[0] !== target.since || !lines || !/^(?:`{3,}|~{3,})\s*orbit\s*$/i.test(lines[0]!.trim()) || lines.slice(1, -1).join("\n") !== target.text) {
          return warn(["这一块刚刚改过，请重新打开。", "This block changed. Open it again."]);
        }
        const text = [lines[0], next.text, lines.at(-1)].join("\n");
        const { out } = await stay.call(patchNote, { file, since: doc.version, edits: [{ do: "replace", at, text }] });
        screen.close();
        toast(host.home, {
          text: ["已修改交互块。", "Block updated."],
          ...(out.back.length ? { action: { label: ["撤销", "Undo"] as Words, onPress: async () => {
            await undo().call(patchNote, { file, since: out.version, edits: out.back });
          } } } : {}),
        });
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        warn(pair(error.says));
      }
    };
    const view = mount(host, screen.el, () => {
      const main: Child[] = [h(WritingField, { label: ["标题", "Title"], value: title, lines: "one", path: target.file })], extra: Child[] = [];
      for (const { id, line, initial, value } of fields) {
        const label = pair(line.words), choices = line.takes.name === "choice" ? line.takes.options : undefined;
        const prose = line.takes.name === "text" && id !== "search" && id !== "under";
        const lines: "one" | "some" = Number(line.takes.schema["maxLength"] ?? 0) > 500 ? "some" : "one";
        const control = choices && choices.length <= 4
          ? h(Segmented, { key: id, label, value, options: [
            ...(!line.needed ? [{ id: "", label: ["自动", "Auto"] as Words }] : []),
            ...choices.map(item => ({ id: item.id, label: item.words ? pair(item.words) : [item.id, item.id] as Words })),
          ] })
          : prose
            ? h(WritingField, { key: id, label, value, lines, placeholder: pair(line.without ?? line.takes.says), path: target.file })
            : h(TextField, { key: id, label, value, placeholder: pair(line.without ?? line.takes.says) });
        (line.needed || initial || id === "as" ? main : extra).push(control);
      }
      return [...main, extra.length ? h(Advanced, { place: `genui.edit.${block.kind?.name}`, holds: ["更多选项", "More options"] }, extra) : null,
        h(Button, { tone: "main", label: ["保存", "Save"], onPress: save })];
    });
    host.life.on(screen.signal, "abort", () => view.end(), { once: true });
  };
}
