import { templateLimits } from "../../contracts/template.ts";
import { normalizeVaultPath, vaultPathInput } from "../../shared/path.ts";
import { Draft } from "../../ui/draft.ts";
import {
  ActionRow, asWritten, component, fill, h, PlainField, s, SettingItemRow, state, UnfoldingAction,
  type From, type Keep, type Words,
} from "../../ui/index.ts";

type Pairs = Readonly<Record<string, string>>;

const pathProblem = (path: string, max: number): Words | undefined => {
  if (!path || path.split("/").some(part => part === "." || part === "..")) {
    return ["请填写从仓库根目录开始的路径。", "Enter a path from the vault root."];
  }
  if (path.length > max) return [`路径最多可有 ${max} 个字符。`, `A path can have at most ${max} characters.`];
};

export const FolderTemplates = component({
  id: "config-folder-templates",
  name: ["文件夹的默认模板", "Templates of folders"],
  purpose: ["为每个文件夹指定一个模板。", "Assigns one default template to each folder."],
  props: {
    items: s.own<Pairs>(),
    keep: s.own<Keep>(),
    locked: s.optional(s.words()),
    onSave: s.own<(next: Pairs) => Promise<boolean>>(),
  },
  words: {
    folder: ["文件夹", "Folder"],
    template: ["模板", "Template"],
    add: ["添加", "Add"],
    save: ["保存", "Save"],
    cancel: ["取消", "Cancel"],
    edit: ["修改 {folder}", "Edit {folder}"],
    remove: ["移除 {folder}", "Remove {folder}"],
    duplicate: ["这个文件夹已有默认模板，请修改原来的设置。", "This folder already has a template. Edit the existing pair."],
    changed: ["原来的设置已更改，请核对后重新选择。", "This pair changed. Check the current template and select the folder again."],
    finish: ["请先保存或取消正在编辑的内容。", "Save or cancel the current edit first."],
    saving: ["正在保存…", "Saving…"],
    failed: ["未能保存，请重试。", "Could not save. Try again."],
  },
  role: "group", keys: [],
  states: { rest: ["添加", "Add"], edit: ["修改", "Edit"] },
}, ui => {
  const draft = new Draft("pair", { folder: "", template: "", original: "", was: "" }, ui.props.peek().keep, ui.host.clock);
  const { folder, template, original, was } = draft.fields;
  const tried = state(false), saving = state(false), failure = state<Words | undefined>(undefined);
  const focus = ({ at }: From, index = 0) => at.closest(".orbit-setting-row")?.querySelectorAll("input")[index]?.focus();
  const cancel = (from: From) => {
    draft.discard();
    tried.value = false;
    failure.value = undefined;
    focus(from);
  };
  const save = async (next: Pairs, from: From, clear: boolean) => {
    if (saving.peek()) return;
    if (!clear) focus(from);
    saving.value = true;
    failure.value = undefined;
    try {
      if (!await ui.props.peek().onSave(next)) failure.value = ui.words("failed");
      else if (clear) cancel(from);
    } catch (error) {
      const says = (error as { says?: { zh: string; en: string } } | null)?.says;
      failure.value = says ? [says.zh, says.en] : ui.words("failed");
    } finally {
      saving.value = false;
    }
  };
  return ({ items, locked }) => {
    const entries = Object.entries(items), before = original.value;
    const name = normalizeVaultPath(folder.value.trim()), path = normalizeVaultPath(template.value.trim());
    const folderProblem = pathProblem(name, templateLimits.folder)
      ?? (before && items[before] !== was.value ? ui.words("changed") : undefined)
      ?? (entries.some(([key]) => key !== before && vaultPathInput(key) === name) ? ui.words("duplicate") : undefined)
      ?? (!before && entries.length >= templateLimits.folders ? [`最多可为 ${templateLimits.folders} 个文件夹指定模板。`, `You can set templates for up to ${templateLimits.folders} folders.`] as Words : undefined);
    const templateProblem = pathProblem(path, templateLimits.path);
    const busy = saving.value ? ui.words("saving") : undefined;
    const without = (key: string): Pairs => Object.fromEntries(entries.filter(([other]) => other !== key));
    return [
      !locked && h(ActionRow, {
        label: ["指定模板", "Assign a template"],
        end: [
          h(UnfoldingAction, { icon: before ? "check" : "plus", words: "shown", label: ui.words(before ? "save" : "add"), blocked: busy, onPress: from => {
            tried.value = true;
            if (folderProblem || templateProblem) return focus(from, folderProblem ? 0 : 1);
            return save({ ...before ? without(before) : items, [name]: path }, from, true);
          } }),
          draft.changed.value && h(UnfoldingAction, { icon: "x", label: ui.words("cancel"), blocked: busy, onPress: cancel }),
        ],
      },
        h(PlainField, { label: ui.words("folder"), value: folder, kind: "path", placeholder: ["会议", "Meetings"], locked: busy, problem: tried.value ? folderProblem : undefined }),
        h(PlainField, { label: ui.words("template"), value: template, kind: "path", placeholder: ["模板/会议.md", "Templates/Meeting.md"], locked: busy, problem: failure.value ?? (tried.value ? templateProblem : undefined) })),
      ...entries.map(([key, value]) => h(SettingItemRow, { key, name: asWritten(key), beside: asWritten(value) },
        !locked && h(UnfoldingAction, { icon: "pencil", words: "icon", label: fill(ui.words("edit"), { folder: asWritten(key) }),
          blocked: busy ?? (draft.changed.value ? ui.words("finish") : undefined), onPress: from => {
            original.value = folder.value = key;
            was.value = template.value = value;
            focus(from, 1);
          } }),
        !locked && h(UnfoldingAction, { icon: "x", words: "icon", label: fill(ui.words("remove"), { folder: asWritten(key) }),
          blocked: busy ?? (before === key ? ui.words("finish") : undefined), onPress: from => save(without(key), from, false) }))),
    ];
  };
});
