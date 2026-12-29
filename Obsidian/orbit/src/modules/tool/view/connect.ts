import {
  accesses, connectDialog, createAccess, localDoor, viewAccess,
} from "../../../contracts/tool.ts";
import type { Context, Draw, Gesture, Key, ModuleState, Of, Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, derived, EmptyState, fill, h, LoadingState, mount, Native,
  screens, Segmented, state, TextField, toast,
  type Child, type From, type Live, type Option, type Surface, type Words,
} from "../../../ui/index.ts";
import { errorWords } from "./list.ts";
import { commandForProgram, type Access } from "./programs.ts";

type AccessView = Of<typeof viewAccess.output>;

const PROGRAMS = [
  { id: "claude-code", label: ["Claude Code", "Claude Code"] as Words, name: "Claude Code" },
  { id: "codex", label: ["Codex", "Codex"] as Words, name: "Codex" },
  { id: "pi", label: ["Pi", "Pi"] as Words, name: "Pi" },
  { id: "other", label: ["其他程序", "Other program"] as Words, name: "" },
] as const;

const copy = {
  title: ["连接程序", "Connect a program"],
  region: ["连接外部程序", "Connect a program"],
  pickHeadline: ["选择要连接的程序", "Choose a program to connect"],
  pickLabel: ["程序", "Program"],
  otherLabel: ["程序名称", "Program name"],
  otherPlaceholder: ["例如：Cursor", "e.g. Cursor"],
  otherMissing: ["请填写程序名称。", "Enter a program name."],
  connect: ["连接", "Connect"],
  cancel: ["取消", "Cancel"],
  done: ["完成", "Done"],
  copy: ["复制", "Copy"],
  copied: ["已复制", "Copied"],
  copyFallback: ["已选中命令，请按快捷键复制。", "Selected the command; press your copy shortcut."],
  runOnce: ["运行一次，{name} 就能在这里工作", "Run this once, and {name} can work here"],
  customHeadline: ["用以下地址和密钥连接 {name}", "Use this address and key to connect {name}"],
  keyNote: ["其中含有密钥：拿到它的人就能以 {name} 的名义在这里工作，直到你断开它。", "It holds a key: who has it works here as {name} until you disconnect it."],
  codexNote: ["其中含有密钥：拿到它的人就能以 {name} 的名义在这里工作，直到你断开它（Codex 会读取环境变量 ORBIT_MCP_TOKEN）。", "It holds a key: who has it works here as {name} until you disconnect it (Codex reads ORBIT_MCP_TOKEN)."],
  calledFirst: ["{name} 已完成首次连接，现在可以在这个仓库里工作了。", "{name} has called for the first time and can now work here."],
  disconnected: ["这个程序已经断开，原密钥不再有效。", "This program was disconnected and its key no longer works."],
  loading: ["正在准备连接命令…", "Preparing the connection command…"],
  revealHeadline: ["查看 {name} 的连接命令", "Show how to connect {name}"],
  revealNote: ["命令中含有密钥，点击后在当前窗口显示。", "The command holds a secret key. Press below to show it here."],
  revealAction: ["显示连接命令", "Show connection command"],
  unavailable: ["此设备或当前版本暂不支持连接外部程序。", "Connecting external programs is not available here yet."],
  actions: ["连接操作", "Connection actions"],
} as const satisfies Record<string, Words>;

function slugForName(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36);
  return base || "program";
}

function hasOp(parts: readonly ModuleState[], id: string): boolean {
  return parts.some(({ of, state: s }) => s !== "off" && Object.values(of.operations ?? {}).some(op => op.id === id));
}

function hasAccesses(parts: readonly ModuleState[]): boolean {
  return parts.some(({ of, state: s }) => s !== "off" && (of.collections ?? []).some(col => col.id === accesses.id));
}

export interface ConnectDialogOptions {
  readonly access?: Key<"access"> | undefined;
  readonly modules: Live<readonly ModuleState[]>;
  readonly accesses: Live<readonly Access[]>;
}

export function renderConnectDialog(
  surface: Surface<any, Stay>,
  options: ConnectDialogOptions,
): () => Child {
  const { stay, screen, life, ground } = surface;

  const chosenProgram = state("claude-code");
  const customName = state("");
  const nameProblem = state<Words | undefined>(undefined);
  const accessKey = state<Key<"access"> | null>(options.access ?? null);
  const details = state<AccessView | null>(null);
  const loading = state(false);
  const needsReveal = state(Boolean(options.access));
  const trouble = state<Words | null>(null);
  const creating = state(false);
  const copied = state(false);
  const sawFirstCall = state(false);
  const wasRemoved = state(false);

  let initialUsed: string | null | undefined = undefined;
  let seenRecord = false;
  let loadSeq = 0;
  let commandNode: HTMLElement | null = null;

  const canCreate = derived(() => hasOp(options.modules.value, createAccess.id));
  const canView = derived(() => hasOp(options.modules.value, viewAccess.id));
  const currentRow = derived(() => {
    const key = accessKey.value;
    if (!key) return undefined;
    return options.accesses.value.find(row => row.access === key);
  });

  const displayName = derived(() => {
    const row = currentRow.value;
    if (row?.name) return row.name;
    const picked = chosenProgram.value;
    if (picked === "other") return customName.value.trim() || "Orbit";
    return PROGRAMS.find(p => p.id === picked)?.name ?? "Orbit";
  });

  const currentAgent = derived(() => currentRow.value?.agent ?? chosenProgram.value);

  const commandInfo = derived(() => {
    const info = details.value;
    if (!info) return null;
    const command = commandForProgram(currentAgent.value, info.url, info.secret, info.line);
    const copyText = command ?? `URL: ${info.url}\nAuthorization: Bearer ${info.secret}`;
    return { command, copyText };
  });

  const commandHeadline = derived<Words>(() => {
    const name = displayName.value;
    const hasLine = Boolean(commandInfo.value?.command);
    return fill(hasLine ? copy.runOnce : copy.customHeadline, { name: [name, name] });
  });

  const keyNote = derived<Words>(() => {
    const name = displayName.value;
    return fill(currentAgent.value === "codex" ? copy.codexNote : copy.keyNote, { name: [name, name] });
  });

  const calledNote = derived<Words>(() => {
    const name = displayName.value;
    return fill(copy.calledFirst, { name: [name, name] });
  });

  const revealHeadline = derived<Words>(() => {
    const name = displayName.value;
    return fill(copy.revealHeadline, { name: [name, name] });
  });

  const loadView = async (key: Key<"access">, press?: Gesture) => {
    if (!canView.peek() || wasRemoved.peek()) return;
    const seq = ++loadSeq;
    loading.value = true;
    trouble.value = null;
    try {
      const outcome = await stay.call(viewAccess, { access: key }, press ? { press } : undefined);
      if (life.ended || seq !== loadSeq) return;
      loading.value = false;
      needsReveal.value = false;
      details.value = outcome.out;
    } catch (error) {
      if (life.ended || seq !== loadSeq) return;
      loading.value = false;
      const code = (error as { readonly code?: string } | null)?.code;
      if (code === "person-only" && !press) {
        needsReveal.value = true;
        trouble.value = null;
      } else {
        trouble.value = errorWords(error);
      }
    }
  };

  life.effect(() => {
    const key = accessKey.value;
    if (!key) return;
    const row = currentRow.value;
    if (row) {
      seenRecord = true;
      wasRemoved.value = false;
      if (initialUsed === undefined) {
        initialUsed = row.used ?? null;
      } else if (initialUsed === null && row.used) {
        sawFirstCall.value = true;
      }
    } else if (seenRecord) {
      wasRemoved.value = true;
      details.value = null;
    }
  });

  const onCreate = async (from: From) => {
    if (creating.value) return;
    trouble.value = null;
    nameProblem.value = undefined;
    const picked = chosenProgram.peek();
    const preset = PROGRAMS.find(item => item.id === picked);
    const name = picked === "other" ? customName.peek().trim() : (preset?.name ?? picked);
    if (!name) {
      nameProblem.value = copy.otherMissing;
      return;
    }
    const agent = picked === "other" ? slugForName(name) : picked;
    const press = screen.pressed(from.event) as Gesture | undefined;
    const viewPress = screen.pressed(from.event) as Gesture | undefined;
    creating.value = true;
    try {
      const outcome = await stay.call(createAccess, { agent, name }, press ? { press } : undefined);
      if (life.ended) return;
      initialUsed = null;
      seenRecord = false;
      sawFirstCall.value = false;
      wasRemoved.value = false;
      copied.value = false;
      needsReveal.value = false;
      details.value = null;
      accessKey.value = outcome.out.access;
      if (viewPress) {
        await loadView(outcome.out.access, viewPress);
      } else {
        needsReveal.value = true;
      }
    } catch (error) {
      if (!life.ended) trouble.value = errorWords(error);
    } finally {
      if (!life.ended) creating.value = false;
    }
  };

  const onReveal = async (from: From) => {
    const key = accessKey.peek();
    if (!key) return;
    const press = screen.pressed(from.event) as Gesture | undefined;
    await loadView(key, press);
  };

  const copyCommand = (text: string) => {
    const win = ground.win.peek();
    const markCopied = () => {
      copied.value = true;
      toast(ground, { key: "tool-connect-copied", text: copy.copied });
    };
    const fallback = () => {
      try {
        const doc = win.document;
        const area = doc.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        doc.body.appendChild(area);
        area.select();
        const ok = doc.execCommand?.("copy");
        area.remove();
        if (ok) {
          markCopied();
          return;
        }
      } catch {
      }
      if (commandNode) {
        const sel = win.getSelection?.();
        const range = win.document.createRange();
        range.selectNodeContents(commandNode);
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
      toast(ground, { key: "tool-connect-select", text: copy.copyFallback });
    };
    if (win.navigator?.clipboard?.writeText) {
      void win.navigator.clipboard.writeText(text).then(markCopied, fallback);
    } else {
      fallback();
    }
  };

  const programOptions: readonly Option[] = PROGRAMS.map(item => ({ id: item.id, label: item.label }));

  return () => {
    const key = accessKey.value;
    if (!key) {
      if (!canCreate.value) {
        return [
          h(EmptyState, {
            key: "no-outside",
            kind: "off",
            icon: "plug",
            reason: copy.title,
            detail: [localDoor.missing.zh, localDoor.missing.en],
          }),
        ];
      }
      const may = stay.may(createAccess, { agent: "claude-code", name: "Claude Code" });
      if (!may.yes && may.code === "off") {
        return [
          h(EmptyState, {
            key: "off-device",
            kind: "off",
            icon: "plug",
            reason: copy.title,
            detail: [may.says.zh, may.says.en],
          }),
        ];
      }
      return [
        h(Native, {
          key: "pick-headline",
          mount: (element, own) => {
            const heading = element.ownerDocument.createElement("h2");
            heading.className = "orbit orbit-tool-headline";
            element.append(heading);
            own.effect(() => {
              heading.textContent = ground.host.language.value === "zh" ? copy.pickHeadline[0] : copy.pickHeadline[1];
            });
          },
        }),
        trouble.value && h(AlertBar, { key: "trouble", tone: "warn", text: trouble.value }),
        h(Segmented, {
          key: "program-picker",
          label: copy.pickLabel,
          along: "column",
          value: chosenProgram,
          options: programOptions,
          onPick: () => {
            nameProblem.value = undefined;
            trouble.value = null;
          },
        }),
        chosenProgram.value === "other" && h(TextField, {
          key: "custom-name",
          label: copy.otherLabel,
          value: customName,
          placeholder: copy.otherPlaceholder,
          problem: nameProblem.value,
          first: true,
        }),
        h(ActionRow, { key: "create-actions", label: copy.actions }, [
          h(Button, {
            key: "connect",
            tone: "main",
            icon: "plug",
            label: copy.connect,
            onPress: onCreate,
          }),
          h(Button, {
            key: "cancel",
            tone: "quiet",
            label: copy.cancel,
            onPress: () => screen.close(),
          }),
        ]),
      ];
    }

    if (wasRemoved.value) {
      return [
        h(AlertBar, { key: "removed", tone: "warn", text: copy.disconnected }),
        h(ActionRow, { key: "removed-actions", label: copy.actions }, [
          h(Button, { key: "done", tone: "quiet", label: copy.done, onPress: () => screen.close() }),
        ]),
      ];
    }

    const shown = commandInfo.value;

    if (loading.value && !shown) {
      return [
        h(LoadingState, { key: "loading", kind: "inline", label: copy.loading }),
      ];
    }

    if (!shown) {
      if (needsReveal.value && canView.value) {
        return [
          h(Native, {
            key: `reveal-headline-${key}`,
            mount: (element, own) => {
              const heading = element.ownerDocument.createElement("h2");
              heading.className = "orbit orbit-tool-headline";
              element.append(heading);
              own.effect(() => {
                const text = revealHeadline.value;
                heading.textContent = ground.host.language.value === "zh" ? text[0] : text[1];
              });
            },
          }),
          h(Native, {
            key: `reveal-note-${key}`,
            mount: (element, own) => {
              const p = element.ownerDocument.createElement("p");
              p.className = "orbit orbit-tool-key-note";
              element.append(p);
              own.effect(() => {
                p.textContent = ground.host.language.value === "zh" ? copy.revealNote[0] : copy.revealNote[1];
              });
            },
          }),
          trouble.value && h(AlertBar, { key: "reveal-error", tone: "warn", text: trouble.value }),
          h(ActionRow, { key: "reveal-actions", label: copy.actions }, [
            h(Button, { key: "reveal", tone: "main", icon: "terminal", label: copy.revealAction, onPress: onReveal }),
            h(Button, { key: "cancel", tone: "quiet", label: copy.cancel, onPress: () => screen.close() }),
          ]),
        ];
      }
      return [
        trouble.value
          ? h(AlertBar, { key: "error", tone: "warn", text: trouble.value })
          : h(EmptyState, { key: "unavailable", kind: "off", icon: "plug", reason: copy.title, detail: copy.unavailable }),
        h(ActionRow, { key: "err-actions", label: copy.actions }, [
          h(Button, { key: "done", tone: "quiet", label: copy.done, onPress: () => screen.close() }),
        ]),
      ];
    }

    return [
      h(Native, {
        key: `headline-${key}`,
        mount: (element, own) => {
          const heading = element.ownerDocument.createElement("h2");
          heading.className = "orbit orbit-tool-headline";
          element.append(heading);
          own.effect(() => {
            const text = commandHeadline.value;
            heading.textContent = ground.host.language.value === "zh" ? text[0] : text[1];
          });
        },
      }),
      h(Native, {
        key: `command-${key}`,
        mount: (element, own) => {
          const pre = element.ownerDocument.createElement("pre");
          pre.className = "orbit orbit-tool-command";
          const code = element.ownerDocument.createElement("code");
          pre.append(code);
          element.append(pre);
          commandNode = pre;
          own.effect(() => {
            code.textContent = commandInfo.value?.copyText ?? "";
          });
          own.own(() => {
            if (commandNode === pre) commandNode = null;
          });
        },
      }),
      h(ActionRow, { key: "command-actions", label: copy.actions }, [
        h(Button, {
          key: "copy",
          tone: "main",
          icon: copied.value ? "check" : "copy",
          label: copied.value ? copy.copied : copy.copy,
          onPress: () => copyCommand(shown.copyText),
        }),
        h(Button, {
          key: "done",
          tone: "quiet",
          label: copy.done,
          onPress: () => screen.close(),
        }),
      ]),
      h(Native, {
        key: `key-note-${key}`,
        mount: (element, own) => {
          const p = element.ownerDocument.createElement("p");
          p.className = "orbit orbit-tool-key-note";
          element.append(p);
          own.effect(() => {
            const text = keyNote.value;
            p.textContent = ground.host.language.value === "zh" ? text[0] : text[1];
          });
        },
      }),
      sawFirstCall.value && h(Native, {
        key: `first-call-${key}`,
        mount: (element, own) => {
          const p = element.ownerDocument.createElement("p");
          p.className = "orbit orbit-tool-connected-note";
          p.setAttribute("role", "status");
          p.setAttribute("aria-live", "polite");
          element.append(p);
          own.effect(() => {
            const text = calledNote.value;
            p.textContent = ground.host.language.value === "zh" ? text[0] : text[1];
          });
        },
      }),
    ];
  };
}

export function drawConnectDialog(
  context: Context,
  initialModules?: () => readonly ModuleState[],
): Draw {
  return (screen, stay) => {
    const host = (screen as { readonly host?: Parameters<typeof mount>[0] }).host
      ?? (context.has(screens) ? context.use(screens).host : undefined);
    if (!host) return;
    mount(host, screen, stay, surface => {
      const input = (screen.input ?? {}) as { readonly access?: Key<"access"> | undefined };
      const { life, ground } = surface;
      const el = screen.el;
      el.classList.add("orbit-tool-connect");
      el.setAttribute("role", "region");
      life.effect(() => {
        const lang = ground.host.language.value;
        el.setAttribute("aria-label", lang === "zh" ? copy.region[0] : copy.region[1]);
      });

      const liveModules = surface.modules<ModuleState>();
      const modules = derived(() => liveModules.value.length ? liveModules.value : (initialModules?.() ?? []));
      const rows = state<readonly Access[]>([]);
      let stopLive: (() => void) | null = null;
      let subscribed = false;

      life.effect(() => {
        const present = hasAccesses(modules.value);
        if (present === subscribed) return;
        subscribed = present;
        stopLive?.();
        stopLive = null;
        if (present) {
          stopLive = stay.live(accesses, {}, next => {
            rows.value = next;
          });
        } else {
          rows.value = [];
        }
      });
      life.own(() => {
        stopLive?.();
      });

      surface.title([connectDialog.name.zh, connectDialog.name.en]);
      const drawDialog = renderConnectDialog(surface, {
        access: input.access,
        modules,
        accesses: rows,
      });

      return () => drawDialog();
    });
  };
}
