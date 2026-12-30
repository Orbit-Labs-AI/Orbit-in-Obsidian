import assert from "node:assert/strict";
import { commentModule } from "../../../src/contracts/comment.ts";
import { documentModule, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { editorModule, fields, type FieldsService } from "../../../src/contracts/editor.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import { offer, Orbit, type Json, type Module, type Setup } from "../../../src/kernel/index.ts";
import { modules as registeredModules } from "../../../src/modules/index.ts";
import { state } from "../../../src/ui/component.ts";
import { selectionsFor } from "../../../src/modules/comment/selections.ts";
import { fakeKeep } from "../../ui/fakes.ts";
import { screens, type Host, type OpenNote, type Picked, type Screens } from "../../../src/ui/host.ts";
import { createTestServices, type TestServicesKit } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { anchorStand } from "./anchor-stand.ts";

export const NOTE_BODY = "# Harbour\n\nOriginal synthetic note.\n";

export interface HarnessOptions {
  readonly seed?: number;
  readonly withTasks?: boolean;
  readonly workspace?: { readonly kind: "solo" | "team"; readonly name: string };
  readonly withUi?: boolean;
  readonly initialNote?: OpenNote | null;
  readonly withAnchors?: boolean;
  readonly withGuard?: boolean;
  readonly extra?: readonly Module[];
  readonly onOpen?: (input: Json | undefined) => void;
  readonly waitComment?: () => Promise<void>;
  readonly waitDocument?: () => Promise<void>;
  readonly waitGuard?: () => Promise<void>;
  /** The window in which views are drawn, and the boxes in them; without them nothing is drawn. */
  readonly drawnIn?: { readonly host: Host; readonly fields: FieldsService };
  readonly noteMargin?: Screens["noteMargin"];
  readonly menuLines?: Screens["lines"];
  readonly texts?: Readonly<Record<string, string>>;
  readonly services?: Setup["services"];
}

export class WiredDevice extends Device {
  readonly #extraSetup: () => Setup;

  constructor(world: World, modules: readonly Module[], person: string, extraSetup: () => Setup) {
    super(world, modules, person);
    this.#extraSetup = extraSetup;
  }

  readonly notices: string[] = [];

  override host() {
    return { ...super.host(), privacy: { tell: (words: { en: string }) => { this.notices.push(words.en); } } };
  }

  override setup(): Setup {
    const base = super.setup();
    const extra = this.#extraSetup();
    return {
      ...base,
      ...extra,
      services: [...(extra.services ?? []), ...(base.services ?? [])],
    };
  }
}

export async function createHarness(options: HarnessOptions = {}) {
  const world = new World(options.seed ?? 21);
  let workspace = options.workspace ?? { kind: "solo" as const, name: "" };
  const activeNote = state<OpenNote | null>(options.initialNote ?? null);
  const picked: { now: Picked["spans"] } = { now: [] };
  const shownPlaces: { readonly path: string; readonly span: { readonly from: number; readonly to: number } | undefined; readonly quiet: boolean }[] = [];
  const openedDialogs: { readonly id: string; readonly input: Json | undefined }[] = [];
  let device!: WiredDevice;

  const connected = registeredModules
    .filter(m => ["access", documentModule.id, editorModule.id, commentModule.id].includes(m.of.id))
    .map(m => m.of.id === documentModule.id && options.waitDocument
      ? { of: m.of, load: async () => { await options.waitDocument!(); return m.load(); } }
      : m.of.id === commentModule.id && options.waitComment
        ? { of: m.of, load: async () => { await options.waitComment!(); return m.load(); } }
        : m);

  let servicesKit!: TestServicesKit;
  const waitOnWorld = (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
    if (signal?.aborted) { resolve(); return; }
    const cancel = world.later(ms, () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    });
    const onAbort = () => {
      cancel();
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  const buildServices = () => {
    servicesKit = createTestServices({
      clock: {
        now: () => world.now,
        wait: (ms, signal) => waitOnWorld(ms, signal),
        woke: () => {},
        frame: () => waitOnWorld(0),
        idle: () => waitOnWorld(0),
      },
      person: "me",
    });
    return servicesKit;
  };
  buildServices();

  const fakeFields: FieldsService = () => ({
    field: () => {
      throw new Error("field not expected in headless wire test");
    },
    composer: () => {
      throw new Error("composer not expected in headless wire test");
    },
    text: () => {
      throw new Error("text not expected in headless wire test");
    },
    show: () => ({ unload() {}, async update() {} }),
  });

  const keep = options.drawnIn?.host.keep ?? fakeKeep();
  const makeScreens = (): Screens => ({
    host: options.drawnIn?.host ?? { keep } as Screens["host"],
    here: options.drawnIn?.host.home ?? {} as Screens["here"],
    get note() {
      return activeNote;
    },
    notes: {
      cursor: () => activeNote.value ? { path: activeNote.value.path, text: NOTE_BODY, offset: 0 } : null,
      picked: () => activeNote.value?.selected ? { path: activeNote.value.path, text: NOTE_BODY, spans: picked.now } : null,
      text: async path => options.texts?.[path] ?? NOTE_BODY,
      show: async (path, place, how) => {
        const span = place && "from" in place ? place : place?.span;
        shownPlaces.push({ path, span, quiet: typeof how === "object" && !!how.quiet });
        activeNote.value = { path, selected: false };
        return "shown";
      },
    },
    stay: signal => device.orbit.stay(device.orbit.me, signal),
    pressed: () => undefined,
    again() {},
    async open(what, input) {
      openedDialogs.push({ id: what.id, input });
      options.onOpen?.(input);
    },
    lines: options.menuLines ?? (() => []),
    ...options.noteMargin ? { noteMargin: options.noteMargin } : {},
  });

  const guard: Module = {
    of: guardModule,
    load: async () => {
      if (options.waitGuard) await options.waitGuard();
      return import("../../../src/modules/guard/index.ts");
    },
  };
  const modules: Module[] = [...servicesKit.modules, ...options.extra ?? [], ...options.withGuard ? [guard] : [], ...connected, ...options.withAnchors ? [anchorStand] : []];
  if (options.withTasks) modules.push(...registeredModules.filter(({ of }) => ["task", "project", "detail"].includes(of.id)));
  device = new WiredDevice(world, modules, "me", () => {
    const extraServices = [...(options.services ?? []), ...options.withUi === false
      ? []
      : [offer(screens, makeScreens()), offer(fields, options.drawnIn?.fields ?? fakeFields)]];
    const language = options.drawnIn?.host.language;
    return servicesKit.setup({
      workspace,
      ...language && { language: () => language.peek() },
      services: extraServices,
    });
  });

  const boot = async () => {
    await device.open();
    await world.finish(servicesKit.attach(device.orbit));
  };
  const bootEarly = async () => {
    const opening = Orbit.open(device.host(), device.modules, device.setup());
    await world.run(world.now + 50);
    device.orbit = await opening;
    const catching = device.orbit.caughtUp();
    await world.run(world.now + 50);
    await catching;
    const attaching = servicesKit.attach(device.orbit);
    await world.run(world.now + 50);
    await attaching;
  };
  const open = async () => {
    await boot();
    await world.finish(device.orbit.part(documentModule.id).start());
    await world.finish(device.orbit.part(editorModule.id).start());
    await world.finish(device.orbit.part(commentModule.id).start());
    await world.run();
  };

  const getRegister = async (): Promise<FileRegister> => {
    let found: FileRegister | undefined;
    const stop = device.orbit.me.items(fileRegister, items => {
      found = items[0]?.code;
    });
    await world.run();
    stop();
    assert.ok(found, "FileRegister must be active");
    return found;
  };

  return {
    world,
    device,
    services: servicesKit,
    picks: () => selectionsFor(keep, device.orbit.me, () => "shared", (a, b) => a === b),
    activeNote,
    picked,
    openedDialogs,
    shownPlaces,
    boot,
    bootEarly,
    open,
    getRegister,
    async reopenIn(next: NonNullable<HarnessOptions["workspace"]>) {
      await device.close();
      workspace = next;
      await open();
    },
    async commonLog() {
      await world.run();
      return Object.fromEntries(device.disk.names().map(name => [name, device.disk.peek(name)]));
    },
    async dispose() {
      await device.close();
      await servicesKit.dispose();
    },
  };
}
