import type { Json, Name, Setting } from "../../contracts/config.ts";
import { component, h, PlainField, s, type Keep, type State, type Words } from "../../ui/index.ts";
import { settingKind, splitSentence, toWords } from "./sentence.ts";
import { problemOf, rangeOf, readTyped, textKindOf, unitOf } from "./value.ts";

/** What an empty text means, where the register has words for it: the program that Orbit finds itself, the branch one is on. */
const emptyWords = (setting: Setting) => {
  const none = (setting.says as { readonly none?: Name } | undefined)?.none;
  return settingKind(setting) === "text" && none ? { placeholder: splitSentence(setting, "").word } : {};
};

/** The field of a text or a number. What was typed and isn't saved waits in `keep` when the page has gone. */
export const SettingField = component({
  id: "config-setting-field",
  name: ["设置的输入框", "Field of a setting"],
  purpose: ["填写一项文字或数字设置；不能保存时说明原因。", "Takes the text or the number of a setting, and says why when it can't be saved."],
  props: {
    setting: s.own<Setting>(),
    stored: s.own<State<string>>(),
    keep: s.own<Keep>(),
    changedBy: s.optional(s.words()),
    onSave: s.own<(value: Json) => Promise<boolean>>(),
    locked: s.optional(s.words()),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"], wrong: ["不能保存，并说明原因", "It can't be saved, with the reason"] },
}, () => {
  return ({ setting, stored, keep, changedBy, locked, onSave }) => {
    const { placeholder } = setting.type as { readonly placeholder?: Name }, whole = settingKind(setting) === "whole", unit = whole ? unitOf(setting) : undefined;
    return h(PlainField, {
      label: toWords(setting.name),
      value: stored,
      kind: whole ? "number" : textKindOf(setting),
      ...whole ? { ...rangeOf(setting), steps: true, debounceMs: 600 } : {},
      ...unit ? { unit: unit.many, ...unit.one ? { unitOne: unit.one } : {} } : {},
      ...placeholder ? { placeholder: toWords(placeholder) } : emptyWords(setting),
      place: "settings",
      keep,
      changedBy,
      ...locked ? { locked } : {},
      validate: raw => problemOf(setting, raw),
      onCommit: async raw => {
        if (!await onSave(readTyped(setting, raw))) throw new Error(`${setting.id} was not saved`);
      },
    });
  };
});

