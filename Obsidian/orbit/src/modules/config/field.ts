import type { Json, Name, Setting } from "../../contracts/config.ts";
import { component, h, PlainField, s, type Keep, type State, type Words } from "../../ui/index.ts";
import { settingKind, toWords } from "./sentence.ts";
import { problemOf, rangeOf, readTyped, textKindOf } from "./value.ts";

/** The field of a text or a number in its slip. What was typed and isn't saved waits in `keep` when the slip has gone. */
export const SettingField = component({
  id: "config-setting-field",
  name: ["设置的输入框", "Field of a setting"],
  purpose: ["在浮卡里填写一项文字或数字设置；不能保存时说明原因。", "Takes the text or the number of a setting in its slip, and says why when it can't be saved."],
  props: {
    setting: s.own<Setting>(),
    stored: s.own<State<string>>(),
    keep: s.own<Keep>(),
    changedBy: s.optional(s.words()),
    onSave: s.own<(value: Json) => Promise<boolean>>(),
    onDefault: s.optional(s.act()),
    onOpen: s.act<[open: boolean]>(),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"], wrong: ["不能保存，并说明原因", "It can't be saved, with the reason"] },
}, ui => {
  const { onOpen } = ui.props.peek();
  onOpen(true);
  ui.life.own(() => onOpen(false));
  return ({ setting, stored, keep, changedBy, onSave, onDefault }) => {
    const { unit, placeholder } = setting.type as { readonly unit?: Name; readonly placeholder?: Name }, whole = settingKind(setting) === "whole";
    return h(PlainField, {
      label: toWords(setting.name),
      value: stored,
      kind: whole ? "slider" : textKindOf(setting),
      ...whole ? rangeOf(setting) : {},
      ...unit ? { unit: toWords(unit) } : {},
      ...placeholder ? { placeholder: toWords(placeholder) } : {},
      place: "slip",
      first: true,
      keep,
      changedBy,
      validate: raw => problemOf(setting, raw),
      onReset: onDefault,
      onCommit: async raw => {
        if (!await onSave(readTyped(setting, raw))) throw new Error(`${setting.id} was not saved`);
      },
    });
  };
});

export const unsavedWords = (text: string): Words => {
  const said = text.length > 80 ? `${text.slice(0, 80)}…` : text;
  return [`还没有保存：${said}`, `Not saved yet: ${said}`];
};
