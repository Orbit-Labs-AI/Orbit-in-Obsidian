import { limits, NEW, nextOf, nexts, saveNext, type Brought, type ChatKey } from "../../../contracts/alphaino.ts";
import type { Handle } from "../../../contracts/mention.ts";
import { listModels } from "../../../contracts/model.ts";
import { privateFiles } from "../../../contracts/services.ts";
import type { Of, Rec } from "../../../kernel/index.ts";
import { DEFAULT_MAX_REQUEST_BYTES } from "../../../shared/model/exchange.ts";
import {
  ActionRow, asWritten, Button, Chip, derived, fill, h, Native, sentence, state, UnfoldingAction,
  type Child, type Life, type Words,
} from "../../../ui/index.ts";
import type { Along, DrawAlong, FileCheckResult } from "./parts.ts";
import { words } from "./words.ts";

type Next = Rec<typeof nexts>;
type ModelList = Of<typeof listModels.output>;

export const MAX_FILE_BYTES = DEFAULT_MAX_REQUEST_BYTES;
const NOTHING: Along = { about: [], files: [] };
const ACCEPT = "image/*,.pdf,.docx,.txt,.md,.csv,.json,.xml,.yaml,.yml,.html,.htm,.canvas";
const PICTURE_EXT = /\.(?:png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i;
const TEXT_EXT = /\.(?:txt|md|markdown|csv|tsv|json|xml|ya?ml|html?|canvas|log)$/i;
const PDF_EXT = /\.pdf$/i;
const DOCX_EXT = /\.docx$/i;

export const isSame = (one: Handle, other: Handle): boolean => JSON.stringify(one.on) === JSON.stringify(other.on);
export const isPicture = (type: string, title: string): boolean => type.toLowerCase().startsWith("image/") || PICTURE_EXT.test(title);

function latin1(bytes: Uint8Array): string {
  const limit = Math.min(bytes.length, 512_000);
  let out = "";
  for (let i = 0; i < limit; i += 4096) {
    out += String.fromCharCode(...bytes.subarray(i, Math.min(limit, i + 4096)));
  }
  return out;
}

/** Fast structural preflight on dropped/picked bytes before Send: size, encryption, image-only PDF scan, damaged container. */
export function inspectAttachment(title: string, type: string, bytes: Uint8Array, size = bytes.byteLength): FileCheckResult {
  if (size > MAX_FILE_BYTES) return "too-large";
  if (isPicture(type, title)) return bytes.byteLength > 0 ? "ok" : "damaged";
  const lowerType = type.toLowerCase();
  if (lowerType === "application/pdf" || PDF_EXT.test(title)) {
    const head = latin1(bytes.subarray(0, 1024));
    if (!head.includes("%PDF-")) return "damaged";
    const body = latin1(bytes);
    if (/\/Encrypt\b/.test(body)) return "locked";
    const hasFont = /\/Font\b/.test(body);
    const hasTextOp = /\bBT\b[\s\S]{0,4000}\b(?:Tj|TJ)\b/.test(body);
    const hasImage = /\/Subtype\s*\/Image\b/.test(body) || /\/XObject\b/.test(body);
    if (!hasFont && !hasTextOp && hasImage) return "no-text";
    if (!hasFont && !hasTextOp && !/\/FlateDecode\b/.test(body)) return "no-text";
    return "ok";
  }
  if (lowerType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || DOCX_EXT.test(title)) {
    if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return "locked";
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return "damaged";
    return "ok";
  }
  if (lowerType.startsWith("text/") || lowerType === "application/json" || TEXT_EXT.test(title)) {
    return "ok";
  }
  return "no-reader";
}

type RejectionReason = Exclude<FileCheckResult, "ok"> | "limit";

export function reasonWords(why: RejectionReason): Words {
  if (why === "limit") return fill(words.attachLimit, { n: String(limits.along) });
  switch (why) {
    case "too-large": return words.fileTooLarge;
    case "locked": return words.fileLocked;
    case "no-text": return words.fileScan;
    case "damaged": return words.fileDamaged;
    case "no-reader": return words.fileNoReader;
    case "closed": return words.fileClosed;
    case "no-file": return words.fileNotHere;
    case "unavailable": return words.fileUnread;
  }
}

interface Rejected {
  readonly id: string;
  readonly title: string;
  readonly why: RejectionReason;
}

interface FileLike {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function filesOfList(list: ArrayLike<FileLike> | null | undefined): FileLike[] {
  if (!list || !list.length) return [];
  const out: FileLike[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (item && typeof item.arrayBuffer === "function") out.push(item);
  }
  return out;
}

function filesFromTransfer(transfer: { readonly files?: ArrayLike<FileLike> | null; readonly items?: ArrayLike<{ readonly kind: string; getAsFile(): FileLike | null }> | null } | null | undefined): FileLike[] {
  if (!transfer) return [];
  const direct = filesOfList(transfer.files);
  if (direct.length) return direct;
  const out: FileLike[] = [];
  if (transfer.items) {
    for (let i = 0; i < transfer.items.length; i += 1) {
      const item = transfer.items[i];
      if (item?.kind === "file") {
        const file = item.getAsFile();
        if (file) out.push(file);
      }
    }
  }
  return out;
}

const isVaultAttachment = (path: string | null): boolean => path !== null && !path.toLowerCase().endsWith(".md");

export const drawAlong: DrawAlong = ({ context, surface, subjects, probe }, chat, model) => {
  const { stay, live, life, ground } = surface;
  const kept = live<Next>(nexts, () => {
    const key = nextOf(chat.value ?? NEW);
    return { where: (row: Next) => row.next === key };
  });
  const now = derived<Along>(() => kept.value[0] ?? NOTHING);
  const rejected = state<readonly Rejected[]>([]);
  const vaultChecks = state<ReadonlyMap<string, FileCheckResult>>(new Map());
  const checkingVault = new Set<string>();
  let rejectedSeq = 0;
  let picker: HTMLInputElement | null = null;

  life.effect(() => {
    void chat.value;
    rejected.value = [];
  });

  const models = surface.answer<ModelList>(listModels, {});
  const activeModel = derived(() => {
    const rows = models.value.value?.models;
    if (!rows?.length) return null;
    const chosen = model.value;
    return chosen ? rows.find(one => one.model === chosen) ?? null : rows.find(one => one.chosen) ?? null;
  });

  const checkVaultHandle = (handle: Handle): FileCheckResult | null => {
    if (handle.on.to !== "file") return null;
    const path = subjects.pathOf(handle);
    if (!isVaultAttachment(path)) return null;
    const key = handle.on.file;
    const cached = vaultChecks.value.get(key);
    if (cached) return cached;
    if (!probe) return "unavailable";
    if (!checkingVault.has(key)) {
      checkingVault.add(key);
      void probe(key, stay.signal).then(res => {
        checkingVault.delete(key);
        if (!life.ended) vaultChecks.value = new Map([...vaultChecks.peek(), [key, res]]);
      }, () => {
        checkingVault.delete(key);
        if (!life.ended) vaultChecks.value = new Map([...vaultChecks.peek(), [key, "unavailable"]]);
      });
    }
    return null;
  };

  const fileWarning = (file: Brought): Words | null => {
    if (isPicture(file.type, file.title)) {
      const current = activeModel.value;
      if (current && !current.seesPictures) return fill(words.noEyes, { model: asWritten(current.name) });
      return null;
    }
    if (!probe) return words.fileUnread;
    return null;
  };

  const sendable = derived<Along>(() => {
    const current = now.value;
    const about = current.about.filter(handle => {
      const res = checkVaultHandle(handle);
      return res === null || res === "ok";
    });
    const files = current.files.filter(file => fileWarning(file) === null);
    return { about, files };
  });

  let writeQueue: Promise<void> = Promise.resolve();
  const serialize = (work: () => Promise<void>): Promise<void> => {
    const run = writeQueue.then(work, work);
    writeQueue = run;
    return run;
  };

  const currentFor = (chatKey: ChatKey | typeof NEW): { readonly about: readonly Handle[]; readonly files: readonly Brought[]; readonly model: string | null; readonly thinking: string | null } => {
    const row = stay.get(nexts, nextOf(chatKey));
    return row
      ? { about: row.about, files: row.files, model: row.model ?? null, thinking: row.thinking ?? null }
      : { about: [], files: [], model: null, thinking: null };
  };

  const leaveOut = (handle: Handle) => serialize(async () => {
    if (life.ended) return;
    const chatKey = chat.peek() ?? NEW;
    const cur = currentFor(chatKey);
    await saveNext(stay, { chat: chatKey, about: cur.about.filter(one => !isSame(one, handle)), files: cur.files, model: cur.model, thinking: cur.thinking });
  });

  const removeFile = (name: string) => serialize(async () => {
    if (life.ended) return;
    const chatKey = chat.peek() ?? NEW;
    const cur = currentFor(chatKey);
    await saveNext(stay, { chat: chatKey, about: cur.about, files: cur.files.filter(one => one.name !== name), model: cur.model, thinking: cur.thinking });
  });

  const dismissRejected = (id: string) => {
    rejected.value = rejected.peek().filter(one => one.id !== id);
  };

  const pushRejected = (title: string, why: RejectionReason) => {
    rejected.value = [...rejected.peek(), { id: `rej:${++rejectedSeq}`, title, why }];
  };

  const ingest = (incoming: readonly FileLike[]): Promise<void> => {
    if (!incoming.length) return Promise.resolve();
    const targetChat = chat.peek() ?? NEW;
    return serialize(async () => {
      if (life.ended) return;
      const cur = currentFor(targetChat);
      const added: Brought[] = [];
      const existing = cur.files;
      for (const file of incoming) {
        const title = (file.name || "attachment").slice(0, 200);
        const type = (file.type || "application/octet-stream").slice(0, 100);
        if (existing.length + added.length >= limits.along) {
          pushRejected(title, "limit");
          continue;
        }
        if (file.size > MAX_FILE_BYTES) {
          pushRejected(title, "too-large");
          continue;
        }
        let bytes: Uint8Array;
        try {
          bytes = new Uint8Array(await file.arrayBuffer());
        } catch {
          pushRejected(title, "damaged");
          continue;
        }
        const verdict = inspectAttachment(title, type, bytes, Math.max(file.size, bytes.byteLength));
        if (verdict !== "ok") {
          pushRejected(title, verdict);
          continue;
        }
        const picture = isPicture(type, title);
        if (!context.has(privateFiles) || (!picture && !probe)) {
          pushRejected(title, "unavailable");
          continue;
        }
        try {
          const name = await context.use(privateFiles).put(bytes);
          if (!existing.some(one => one.name === name) && !added.some(one => one.name === name)) {
            added.push({ name, title, type });
          }
        } catch (error) {
          ground.host.report(error, ground);
          pushRejected(title, "unavailable");
        }
      }
      if (added.length && !life.ended) {
        const latest = currentFor(targetChat);
        const merged = [...latest.files, ...added.filter(one => !latest.files.some(old => old.name === one.name))].slice(0, limits.along);
        await saveNext(stay, { chat: targetChat, about: latest.about, files: merged, model: latest.model, thinking: latest.thinking });
      }
    });
  };

  const hear = (composer: HTMLElement, end: Life = life): void => {
    end.on(composer, "paste", event => {
      const files = filesFromTransfer((event as ClipboardEvent).clipboardData as never);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      void ingest(files);
    }, { capture: true });
    end.on(composer, "dragover", event => {
      const dt = (event as DragEvent).dataTransfer;
      if (dt && (dt.files?.length || [...dt.types ?? []].includes("Files"))) {
        event.preventDefault();
      }
    }, { capture: true });
    end.on(composer, "drop", event => {
      const files = filesFromTransfer((event as DragEvent).dataTransfer as never);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      void ingest(files);
    }, { capture: true });
  };

  const openPicker = () => {
    picker?.click();
  };

  return {
    now,
    sendable,
    hear,
    chips: always => {
      const handles = [
        ...always.map(handle => ({ handle, stays: true })),
        ...now.value.about.filter(one => !always.some(other => isSame(one, other))).map(handle => ({ handle, stays: false })),
      ];
      const files = now.value.files;
      const refused = rejected.value;
      const warnings: Child[] = [];
      const seenWarnings = new Set<string>();
      const warnOnce = (text: Words) => {
        const key = `${text[0]}\0${text[1]}`;
        if (seenWarnings.has(key)) return;
        seenWarnings.add(key);
        warnings.push(sentence(text, {}, "side"));
      };

      const items: Child[] = [
        ...handles.map(({ handle, stays }) => {
          const what: Words = subjects.nameOf(handle, stay);
          const standing = subjects.standing(handle);
          const vaultStatus = checkVaultHandle(handle);
          if (vaultStatus && vaultStatus !== "ok") {
            const whyText = reasonWords(vaultStatus);
            warnOnce([`${what[0]}：${whyText[0]}`, `${what[1]}: ${whyText[1]}`]);
          }
          const body = standing.lost
            ? h(Chip, { label: what })
            : h(Button, { label: what, onPress: () => subjects.show(handle, stay) });
          return sentence(["{about}{standing}{take}", "{about}{standing}{take}"], {
            about: sentence(words.about, { what: body }, "side"),
            standing: standing.says ? h(Chip, { label: standing.says }) : null,
            take: !stays ? h(UnfoldingAction, { icon: "x", words: "icon", label: fill(words.take, { what }), onPress: () => leaveOut(handle) }) : null,
          }, "side");
        }),
        ...files.map(file => {
          const what = asWritten(file.title);
          const warn = fileWarning(file);
          if (warn) warnOnce(warn);
          return sentence(["{chip}{take}", "{chip}{take}"], {
            chip: h(Chip, { icon: isPicture(file.type, file.title) ? "image" : "file-text", label: what }),
            take: h(UnfoldingAction, { icon: "x", words: "icon", label: fill(words.take, { what }), onPress: () => removeFile(file.name) }),
          }, "side");
        }),
        ...refused.map(item => {
          const what = asWritten(item.title);
          const whyText = reasonWords(item.why);
          warnOnce(item.why === "limit" ? whyText : [`${item.title}：${whyText[0]}`, `${item.title}: ${whyText[1]}`]);
          return sentence(["{chip}{take}", "{chip}{take}"], {
            chip: h(Chip, { icon: "file-warning", label: what }),
            take: h(UnfoldingAction, { icon: "x", words: "icon", label: fill(words.take, { what }), onPress: () => dismissRejected(item.id) }),
          }, "side");
        }),
        h(UnfoldingAction, { icon: "paperclip", words: "unfold", label: words.attach, onPress: openPicker }),
        h(Native, {
          key: "picker",
          mount(el: HTMLElement, own: Life) {
            const input = el.ownerDocument.createElement("input");
            input.type = "file";
            input.multiple = true;
            input.accept = ACCEPT;
            input.hidden = true;
            input.tabIndex = -1;
            input.className = "orbit-chat-file-input";
            el.append(input);
            picker = input;
            own.on(input, "change", () => {
              const picked = filesOfList(input.files as never);
              input.value = "";
              if (picked.length) void ingest(picked);
            });
            own.own(() => {
              if (picker === input) picker = null;
              input.remove();
            });
          },
        }),
      ];

      return [
        h(ActionRow, { label: words.acts }, items),
        ...warnings,
      ];
    },
  };
};
