import { templateLimits } from "../../contracts/template.ts";
import { normalizeVaultPath } from "../../shared/path.ts";
import { Draft } from "../../ui/draft.ts";
import {
  ActionRow, asWritten, component, derived, fill, h, PlainField, s, SettingItemRow, state, UnfoldingAction,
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
    onSave: s.own<(next: Pairs, typed: boolean) => Promise<boolean>>(),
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
  role: "group", keys: [
    { press: "Enter", does: ["保存文件夹和模板", "Save the folder and template"] },
    { press: "Escape", does: ["取消本次修改", "Cancel this edit"] },
  ],
  states: { rest: ["添加", "Add"], edit: ["修改", "Edit"] },
}, ui => {
  const draft = new Draft("pair", { folder: "", template: "", original: "", was: "" }, ui.props.peek().keep, ui.host.clock);
  const { folder, template, original, was } = draft.fields;
  const tried = state(false), saving = state(false), failure = state<Words | undefined>(undefined);
  const focus = ({ at }: Pick<From, "at">, index = 0) => at.closest(".orbit-setting-row")?.querySelectorAll("input")[index]?.focus();
  const cancel = (from: Pick<From, "at">) => {
    draft.discard();
    tried.value = false;
    failure.value = undefined;
    focus(from);
  };
  const save = async (next: Pairs, from: Pick<From, "at">, clear: boolean) => {
    if (saving.peek()) return;
    if (!clear) focus(from);
    saving.value = true;
    failure.value = undefined;
    try {
      const accepted = await ui.props.peek().onSave(next, clear);
      if (clear && accepted) cancel(from);
      else if (clear) failure.value = ui.words("failed");
    } catch (error) {
      const says = (error as { says?: { zh: string; en: string } } | null)?.says;
      failure.value = says ? [says.zh, says.en] : ui.words("failed");
    } finally {
      saving.value = false;
    }
  };
  ui.life.effect(() => {
    void draft.values.value;
    failure.value = undefined;
  });
  const pair = derived(() => {
    const { items } = ui.props.value, before = original.value;
    const name = normalizeVaultPath(folder.value.trim()), path = normalizeVaultPath(template.value.trim());
    const folders = Object.keys(items);
    const folderProblem = pathProblem(name, templateLimits.folder)
      ?? (before && items[before] !== was.value ? ui.words("changed") : undefined)
      ?? (folders.some(key => key !== before && normalizeVaultPath(key) === name) ? ui.words("duplicate") : undefined)
      ?? (!before && folders.length >= templateLimits.folders ? [`最多可为 ${templateLimits.folders} 个文件夹指定模板。`, `You can set templates for up to ${templateLimits.folders} folders.`] as Words : undefined);
    return { before, name, path, folderProblem, templateProblem: pathProblem(path, templateLimits.path) };
  });
  const without = (key: string): Pairs => Object.fromEntries(Object.entries(ui.props.peek().items).filter(([other]) => other !== key));
  const submit = (from: Pick<From, "at">) => {
    if (saving.peek() || ui.props.peek().locked) return;
    tried.value = true;
    failure.value = undefined;
    const { before, name, path, folderProblem, templateProblem } = pair.peek();
    if (folderProblem || templateProblem) return focus(from, folderProblem ? 0 : 1);
    return save({ ...before ? without(before) : ui.props.peek().items, [name]: path }, from, true);
  };
  const onDraftKey = (key: "Enter" | "Escape", at: Element) => {
    if (saving.peek() || ui.props.peek().locked) return false;
    if (key === "Enter") void submit({ at });
    else if (draft.changed.peek() || tried.peek()) cancel({ at });
    else return false;
    return true;
  };
  return ({ items, locked }) => {
    const { before, folderProblem, templateProblem } = pair.value;
    const busy = saving.value ? ui.words("saving") : undefined;
    return [
      !locked && h(ActionRow, {
        label: ["指定模板", "Assign a template"],
        end: [
          h(UnfoldingAction, { icon: before ? "check" : "plus", words: "shown", label: ui.words(before ? "save" : "add"), blocked: busy, onPress: submit }),
          draft.changed.value && h(UnfoldingAction, { icon: "x", label: ui.words("cancel"), blocked: busy, onPress: cancel }),
        ],
      },
        h(PlainField, { label: ui.words("folder"), value: folder, onDraftKey, kind: "path", placeholder: ["会议", "Meetings"], locked: busy, problem: tried.value ? folderProblem : undefined }),
        h(PlainField, { label: ui.words("template"), value: template, onDraftKey, kind: "path", placeholder: ["模板/会议.md", "Templates/Meeting.md"], locked: busy, problem: (tried.value ? templateProblem : undefined) ?? failure.value })),
      ...Object.entries(items).map(([key, value]) => h(SettingItemRow, { key, name: asWritten(key), beside: asWritten(value) },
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
