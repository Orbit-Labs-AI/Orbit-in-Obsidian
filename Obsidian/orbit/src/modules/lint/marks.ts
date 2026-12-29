import { createElement } from "preact";
import { patchNote } from "../../contracts/docmodel.ts";
import type { NoteMark, NoteMarkClick, NoteMarkHost, NoteMarksCode } from "../../contracts/editor.ts";
import { markInNotes, putAside, type NoteRepair } from "../../contracts/lint.ts";
import { Refusal, type Context, type Stop } from "../../kernel/index.ts";
import { Button, h, popover, screens, toast, type Child, type Words } from "../../ui/index.ts";
import type { LintDesk } from "./desk.ts";
import type { Checked, Found } from "./parts.ts";

const W = {
  title: ["笔记问题", "Note problem"],
  repaired: ["已按所选方式修改。", "Repaired."],
  undo: ["撤销", "Undo"],
  undone: ["已撤销修改。", "Repair undone."],
  setAside: ["不再提示", "Stop showing"],
  asideDone: ["已设为不再提示。", "Set aside on this device."],
  changed: ["笔记刚被修改，正在重新检查。", "The note just changed; checking again."],
} as const satisfies Record<string, Words>;

const pair = (w: { readonly zh: string; readonly en: string }): Words => [w.zh, w.en];

interface MarkPayload {
  readonly finding: Found;
  readonly checked: Checked;
}

export function createMarks(context: Context, desk: LintDesk): NoteMarksCode {
  return {
    watch(host: NoteMarkHost): () => void {
      let followStop: Stop | null = null;

      const publish = (checked: Checked | null) => {
        if (!checked || !context.setting(markInNotes)) {
          host.set([], host.version);
          return;
        }
        const marks: NoteMark[] = [];
        for (let i = 0; i < checked.findings.length; i++) {
          const finding = checked.findings[i]!;
          if (finding.level !== "wrong" || finding.aside) continue;
          const from = Math.max(0, Math.min(finding.from, host.length));
          const to = Math.max(from, Math.min(finding.to, host.length));
          if (from === to) continue;
          marks.push({
            id: `lint:${i}:${finding.rule}:${from}:${to}`,
            from,
            to,
            kind: "inline",
            tone: "warn",
            className: "orbit-lint-mark",
            title: finding.says,
            data: { finding, checked } satisfies MarkPayload,
          });
        }
        host.set(marks, host.version);
      };

      const syncEnabled = () => {
        const enabled = context.setting(markInNotes);
        if (enabled && !followStop) {
          followStop = desk.follow(host.note, checked => publish(checked));
        } else if (!enabled && followStop) {
          followStop();
          followStop = null;
          publish(null);
        }
      };

      const stopSetting = context.settings([markInNotes], syncEnabled);
      const stopChange = host.onChange(() => {
        if (context.setting(markInNotes)) desk.edited(host.note);
      });
      syncEnabled();

      return () => {
        stopSetting();
        stopChange();
        if (followStop) {
          followStop();
          followStop = null;
        }
        host.set([], host.version);
      };
    },

    onClick(click: NoteMarkClick): void {
      const payload = click.mark.data as MarkPayload | undefined;
      if (!payload || !context.has(screens)) return;
      const ui = context.use(screens);
      const { finding, checked } = payload;
      const ground = ui.here;

      const applyRepair = async (repair: NoteRepair, close: () => void) => {
        close();
        const stay = ui.stay(context.signal);
        try {
          const written = await desk.repair(checked, [repair], stay);
          toast(ground, {
            key: `lint.repair:${checked.path}`,
            text: W.repaired,
            ...(written.back.length && {
              action: {
                label: W.undo,
                onPress: async () => {
                  await stay.call(patchNote, { file: written.path, since: written.version, edits: [...written.back] });
                  desk.refresh(written.path);
                  toast(ground, { key: `lint.undo:${written.path}`, text: W.undone });
                },
              },
            }),
          });
        } catch (error) {
          if (error instanceof Refusal && (error.code === "changed" || error.code === "gone" || error.code === "words" || error.code === "unsure")) {
            desk.refresh(checked.path);
            toast(ground, { key: `lint.stale:${checked.path}`, text: W.changed });
          } else {
            ground.host.report(error, ground);
          }
        }
      };

      const stopShowing = async (close: () => void, event?: unknown) => {
        close();
        const stay = ui.stay(context.signal);
        const press = ui.pressed(event);
        await stay.call(putAside, { rule: finding.rule, words: finding.words, aside: true }, press ? { press } : undefined);
        desk.refresh(checked.path);
        toast(ground, { key: `lint.aside:${finding.rule}`, text: W.asideDone });
      };

      const open = popover({
        title: W.title,
        draw: (close): Child =>
          createElement("div", { class: "orbit-lint-popover" },
            createElement("p", { class: "orbit-lint-popover-says" }, finding.says),
            createElement("div", { class: "orbit-lint-popover-actions" },
              ...finding.repairs.map((repair, idx) =>
                h(Button, {
                  key: String(idx),
                  label: pair(repair.says),
                  tone: idx === 0 ? "main" : "quiet",
                  onPress: () => applyRepair(repair, close),
                }),
              ),
              h(Button, {
                label: W.setAside,
                tone: "quiet",
                onPress: from => stopShowing(close, from.event),
              }),
            ),
          ),
      });
      open({ ground, life: ground.host.life, at: click.target, spot: click.rect, event: click.event });
    },
  };
}
