import { blanks, items, openItem, type BlankKey, type ItemCode, type ItemData, type Values } from "../../contracts/detail.ts";
import { fileRegister, pagePrivacy, type FileRegister } from "../../contracts/document.ts";
import type { DraftKey, DraftPlaceCode } from "../../contracts/editor.ts";
import { Refusal, type Collection, type Context, type Item, type Key, type Name, type Stay } from "../../kernel/index.ts";
import { noteTitle } from "../../shared/path.ts";
import { screens } from "../../ui/host.ts";
import { nameOfField, sameDraft } from "./rules.ts";

const STEP_NAMES: Readonly<Record<string, Name>> = {
  "send-back": { zh: "要求修改", en: "Request changes" },
  "give-back": { zh: "交还", en: "Give back" },
  withdraw: { zh: "撤回审阅", en: "Withdraw the review" },
  cancel: { zh: "取消", en: "Cancel" },
  object: { zh: "提出异议", en: "Raise an objection" },
  reason: { zh: "补充理由", en: "Add the reason" },
};

const NOTE_FALLBACK: Name = { zh: "说明", en: "Note" };

function slotLabel(data: ItemData, slot: string, workspace: "solo" | "team", labels?: Readonly<Record<string, Name>>): Name {
  if (slot.startsWith("step:")) return STEP_NAMES[slot.slice(5)] ?? NOTE_FALLBACK;
  const raw = slot.startsWith("add:") ? slot.slice(4) : slot;
  const field = data.fields[raw];
  if (field) return nameOfField(field, workspace);
  const part = data.parts[raw];
  if (part) return part.name;
  return labels?.[raw] ?? data.name;
}

export function detailDraftPlace(context: Context): DraftPlaceCode {
  let kinds: readonly Item<ItemData, ItemCode>[] = [];
  let regItem: Item<unknown, FileRegister> | undefined;
  let homes = new Map<string, { readonly of: Collection<any>; readonly labels: Readonly<Record<string, Name>> }>();
  let liveStay: Stay | undefined;

  const stay = (): Stay | undefined => {
    if (liveStay) return liveStay;
    if (!context.has(screens)) return undefined;
    return liveStay = context.use(screens).stay(context.signal);
  };

  context.defer(() => { liveStay = undefined; });
  context.defer(context.items(items, all => { kinds = all; }));
  context.defer(context.items(fileRegister, all => { regItem = all[0]; }));
  context.defer(context.modules(all => {
    homes = new Map(all.flatMap(({ of: { collections = [], labels = {} } }) =>
      collections.flatMap(of => {
        const kind = Object.values(of.key)[0]?.prefix;
        return kind && of.place !== "device" ? [[kind, { of, labels }] as const] : [];
      }),
    ));
  }));

  const parse = (parts: DraftKey) => {
    if (parts.length < 5 || parts[0] !== "detail") return null;
    const [, person, workspace, item, slot] = parts;
    if (!person || !workspace || !item || !slot) return null;
    if (person !== context.me || workspace !== context.workspace.name) return null;
    return { item, slot };
  };

  const blankOf = (key: string) => {
    const row = context.get(blanks, key as BlankKey);
    if (!row || !sameDraft(row, context.me, context.workspace.name)) return null;
    const kind = kinds.find(one => one.data.creates?.by.id === row.by);
    if (!kind?.data.creates) return null;
    const titleField = Object.entries(kind.data.fields).find(([, field]) => field.in === "title")?.[0];
    const title = titleField ? String((row.values as Values)[titleField] ?? "").trim() : "";
    return { kind, title, creates: kind.data.creates.name };
  };

  const itemOf = (item: string) => {
    const prefix = item.split(":", 1)[0] ?? "";
    const kind = kinds.find(one => one.data.kind === prefix);
    if (!kind) return null;
    const look = stay() ?? context;
    const home = homes.get(prefix);
    if (home) {
      let row: unknown;
      try { row = look.get(home.of, item); } catch { return null; }
      if (!row) return null;
      if (prefix === "review") {
        const file = (row as { readonly file?: Key<"file"> | null }).file;
        if (!file) return null;
        const reg = regItem?.code;
        if (reg) {
          const about = reg.about(reg.canonical(file, look), look);
          if (about.is !== "here" || !about.path || reg.privacy(about.path, look) !== "shared") return null;
          return { kind, home, title: noteTitle(about.path) || about.path };
        }
        const filesHome = homes.get("file");
        let fileRow: { readonly path?: string; readonly gone?: boolean } | undefined;
        if (filesHome) {
          try { fileRow = look.get(filesHome.of, file) as typeof fileRow; } catch { return null; }
        }
        if (!fileRow?.path || fileRow.gone || pagePrivacy(context.workspace, fileRow.path) !== "shared") return null;
        return { kind, home, title: noteTitle(fileRow.path) || fileRow.path };
      }
      const raw = look.nameOf(item);
      return { kind, home, title: raw && raw !== item ? raw : "" };
    }
    const raw = look.nameOf(item);
    return raw && raw !== item ? { kind, home: undefined, title: raw } : null;
  };

  return {
    name(parts) {
      const parsed = parse(parts);
      if (!parsed) return undefined;
      if (parsed.item.startsWith("blank:")) {
        const found = blankOf(parsed.item);
        if (!found) return undefined;
        const field = slotLabel(found.kind.data, parsed.slot, context.workspace.kind);
        return found.title
          ? { zh: `${field.zh} · ${found.creates.zh}“${found.title}”`, en: `${field.en} in ${found.creates.en} “${found.title}”` }
          : { zh: `${field.zh} · ${found.creates.zh}`, en: `${field.en} in ${found.creates.en}` };
      }
      const found = itemOf(parsed.item);
      if (!found) return undefined;
      const field = slotLabel(found.kind.data, parsed.slot, context.workspace.kind, found.home?.labels);
      return found.title
        ? { zh: `${field.zh} · ${found.title}`, en: `${field.en} in ${found.title}` }
        : field;
    },
    async open(parts) {
      const parsed = parse(parts);
      if (!parsed) return false;
      if (parsed.item.startsWith("blank:")) {
        if (!blankOf(parsed.item)) return false;
      } else {
        const prefix = parsed.item.split(":", 1)[0] ?? "";
        const kind = kinds.find(one => one.data.kind === prefix);
        if (!kind) return false;
        if (!kind.code) {
          try { await kind.load(); } catch { return false; }
        }
        if (prefix === "review" && regItem && !regItem.code) {
          try { await regItem.load(); } catch {}
        }
        if (!itemOf(parsed.item)) return false;
      }
      try {
        await (stay() ?? context.own).call(openItem, { item: parsed.item as Key, at: parsed.slot });
        return true;
      } catch (error) {
        if (error instanceof Refusal) return false;
        throw error;
      }
    },
  };
}
