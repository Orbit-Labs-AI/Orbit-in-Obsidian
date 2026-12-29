import { markdownReaders, type MarkdownReader } from "../../../contracts/export.ts";
import type { MarkdownBundle } from "../../../platform/markdown-place.ts";
import { taken, type Taken } from "../../../shared/outgoing.ts";
import { AlertBar, asWritten, Checkbox, counted, fill, h, Segmented, state, type Child, type Fold, type Life, type Place, type Words } from "../../../ui/index.ts";
import type { ExportModule } from "../module.ts";
import { listed, previewItem, saving, several, sizeOf, word } from "../options.ts";
import type { ExportSession } from "../session.ts";

export interface ShowMarkdownHandle {
  update(text: string): Promise<void>;
  unload(): void;
}

export type ShowMarkdown = (parent: HTMLElement, life: Life, text: string, note?: string) => ShowMarkdownHandle;

const words = {
  reader: ["给谁看", "For whom"],
  as: ["保存方式", "Save as"],
  folder: ["文件夹", "Folder"],
  archive: ["压缩包 (.zip)", "ZIP archive"],
  properties: ["笔记属性", "Properties"],
  noProperties: ["不带属性", "No properties"],
  someProperties: ["带 {count}", "With {count}"],
  vault: ["Markdown 压缩包会保存在这个仓库里。PDF 要在电脑上的 Obsidian 中导出。", "The Markdown archive will be saved in this vault. For a PDF, use Obsidian on a computer."],
  embedsWarn: ["正文包含其他笔记的内容（{notes}），导出后会一并带出。", "Words from other notes are included ({notes}) and will leave the vault."],
  embedsMore: ["{first} 等 {count} 篇笔记", "{first} and {more} more"],
  omitEmbeds: ["不带上", "Leave them out"],
  embedsOff: ["已排除嵌入的其他笔记。", "Embedded notes are left out."],
  includeEmbeds: ["重新带上", "Include them"],
  view: ["显示方式", "View"],
  preview: ["预览", "Preview"],
  source: ["原文", "Source"],
  file: ["查看文件", "File"],
  goesAlong: ["一并带出", "Going along"],
  staysHere: ["留在仓库中", "Stays in the vault"],
  pictures: ["图片和附件", "Pictures and files"],
  missing: ["未能读取", "Could not read"],
  otherNotes: ["包含其他笔记的文字", "Other notes whose words are in it"],
  addresses: ["网址", "Web addresses"],
  clean: ["没有额外带出的文件、其他笔记或网址，也没有内容被移除。", "Nothing extra goes along, and nothing was left out."],
} satisfies Record<string, Words>;

const READER_OPTIONS = (Object.entries(markdownReaders) as [MarkdownReader, { readonly zh: string; readonly en: string }][])
  .map(([id, { zh, en }]) => ({ id, label: [zh, en] as Words }));
const AS_OPTIONS = [
  { id: "folder", label: words.folder },
  { id: "archive", label: words.archive },
] as const;

const labelOf = (kind: Taken, zh: boolean) => zh ? taken[kind].zh : taken[kind].en;

export function exportFolderPath(parent: string, firstWritten: string): string {
  const sep = parent.includes("\\") && !parent.includes("/") ? "\\" : "/";
  const base = parent.endsWith(sep) ? parent.slice(0, -1) : parent;
  if (!firstWritten.startsWith(base + sep)) return parent;
  const rest = firstWritten.slice(base.length + 1);
  const slash = rest.search(/[\\/]/);
  return slash < 0 ? base : base + sep + rest.slice(0, slash);
}

function propertiesWord(session: ExportSession): Child | null {
  const available = session.mdAllProperties.value;
  if (!available.length) return null;
  const chosen = session.mdProperties.value;
  const value = chosen.length
    ? fill(words.someProperties, { count: counted(chosen.length, "项属性", "property", "properties") })
    : words.noProperties;
  return word("md-properties", words.properties, {
    slip: () => available.map(name => {
      const checked = state(session.mdProperties.value.includes(name));
      return h(Checkbox, {
        key: name,
        label: asWritten(name),
        checked,
        onChange: next => {
          const current = session.mdProperties.peek();
          session.mdProperties.value = next
            ? [...new Set([...current, name])]
            : current.filter(item => item !== name);
        },
      });
    }),
  }, value);
}

export function markdownFacts(session: ExportSession, module: ExportModule): Child {
  const mobile = module.wordAdapter.isMobile;
  const facts: Place[] = [
    word("md-reader", words.reader, { options: READER_OPTIONS, value: session.mdReader }),
  ];
  if (session.files.length > 1) facts.push(several(session.options));
  if (!mobile) {
    facts.push(word("md-as", words.as, { options: AS_OPTIONS, value: session.mdAs }));
  }
  const props = propertiesWord(session);
  if (props) facts.push(props);
  if (mobile) facts.push(words.vault);
  return listed(facts);
}

export function markdownAlerts(session: ExportSession): Child {
  const bundle = session.mdBundle.value;
  if (bundle && bundle.notes.length > 0) {
    const shown = bundle.notes.length <= 3
      ? asWritten(bundle.notes.join(", "))
      : fill(words.embedsMore, { first: asWritten(bundle.notes.slice(0, 2).join(", ")), count: bundle.notes.length, more: bundle.notes.length - 2 });
    return h(AlertBar, {
      key: "md-embeds",
      tone: "warn",
      text: fill(words.embedsWarn, { notes: shown }),
      exits: [{ label: words.omitEmbeds, onPress: () => { session.mdIncludeEmbeds.value = false; } }],
    });
  }
  if (!session.mdIncludeEmbeds.value) {
    return h(AlertBar, {
      key: "md-embeds-off",
      tone: "ink",
      text: words.embedsOff,
      exits: [{ label: words.includeEmbeds, onPress: () => { session.mdIncludeEmbeds.value = true; } }],
    });
  }
  return null;
}

export function markdownBar(session: ExportSession): Child {
  const bundle = session.mdBundle.value;
  if (!bundle) return null;
  const files = bundle.texts;
  const mode = h(Segmented, {
    key: "md-mode",
    label: words.view,
    value: session.mdMode,
    options: [
      { id: "preview", label: words.preview },
      { id: "source", label: words.source },
    ],
  });
  if (files.length <= 1) return mode;
  const picker = word("md-file", words.file, {
    options: files.map((entry, index) => ({ id: String(index), label: asWritten(entry.to) })),
    value: session.mdFile,
  });
  return [mode, picker];
}

export function markdownFolds(session: ExportSession, module: ExportModule): readonly Fold[] {
  if (module.wordAdapter.isMobile) return [];
  return [{ id: saving.id, says: saving.title, draw: () => session.options.draw(saving) }];
}

function renderSide(side: HTMLElement, bundle: MarkdownBundle, zh: boolean): void {
  side.replaceChildren();
  const say = ([z, e]: Words) => zh ? z : e;
  function group(heading: string, items: readonly string[], notes = false, count = items.length) {
    const block = previewItem(side, "div", "md-group");
    if (notes) block.classList.add("orbit-export-md-group-notes");
    const head = previewItem(block, "div", "md-heading");
    previewItem(head, "span", "", heading);
    previewItem(head, "span", "md-count", String(count));
    if (!items.length) return;
    const list = previewItem(block, "ul", "md-list");
    for (const item of items) previewItem(list, "li", "", item);
  }
  const { files, missing, notes, addresses, stays } = bundle;
  if (files.length || missing.length || notes.length || addresses.length) {
    previewItem(side, "h4", "md-section", say(words.goesAlong));
    if (notes.length) group(say(words.otherNotes), notes, true);
    if (files.length) group(say(words.pictures), files.map(file => `${file.to} (${sizeOf(file.bytes)})`));
    if (missing.length) group(say(words.missing), missing);
    if (addresses.length) group(say(words.addresses), addresses);
  } else if (!stays.length) {
    previewItem(side, "p", "md-empty", say(words.clean));
  }
  if (stays.length) {
    previewItem(side, "h4", "md-section", say(words.staysHere));
    for (const entry of stays) group(labelOf(entry.kind, zh), entry.what.filter(Boolean), false, entry.what.length);
  }
}

export function drawMarkdownLook(container: HTMLElement, life: Life, session: ExportSession, module: ExportModule): void {
  container.replaceChildren();
  const layout = previewItem(container, "div", "md");
  const main = previewItem(layout, "div", "md-main");
  const side = previewItem(layout, "aside", "md-side");

  let previewLife: Life | null = null;
  let previewHandle: ShowMarkdownHandle | null = null;
  let previewNote: string | undefined;

  const clearPreview = () => {
    previewHandle?.unload();
    previewHandle = null;
    previewLife?.end();
    previewLife = null;
    previewNote = undefined;
  };
  life.own(clearPreview);

  life.effect(() => {
    const bundle = session.mdBundle.value;
    const mode = session.mdMode.value;
    const index = Math.min(Math.max(0, Number(session.mdFile.value) || 0), Math.max(0, (bundle?.texts.length ?? 1) - 1));
    const zh = module.ui.host.language.value === "zh";
    if (!bundle) {
      clearPreview();
      main.replaceChildren();
      side.replaceChildren();
      return;
    }
    renderSide(side, bundle, zh);
    const active = bundle.texts[index] ?? bundle.texts[0];
    const text = active?.text ?? "";
    const notePath = session.files.length === 1 ? session.files[0]?.path : undefined;
    const show = module.markdown?.show;
    if (mode === "source" || !show) {
      clearPreview();
      main.replaceChildren();
      previewItem(main, "pre", "source", text);
      return;
    }
    if (previewHandle && previewNote === notePath) {
      void previewHandle.update(text);
      return;
    }
    clearPreview();
    main.replaceChildren();
    const host = previewItem(main, "div", "md-preview");
    previewLife = life.child();
    previewNote = notePath;
    previewHandle = show(host, previewLife, text, notePath);
  });
}
