import themes from "../../host/themes.json" with { type: "json" };
import { OTHERS, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = {};

interface Box {
  readonly name: string;
  readonly kind: "field" | "composer" | "text";
  readonly shape: "line" | "short" | "long";
  readonly height?: string;
  readonly plain?: boolean;
}

interface Look {
  readonly frame: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly chain: Record<string, string>;
}

interface LabWindow {
  app: { embedRegistry?: unknown };
  __lab: {
    open(options: Record<string, unknown>): number;
    close(id: number): void;
    lookAgain(): void;
    held: Array<{
      readonly field: {
        text: string;
        readonly kind: string;
        readonly el: HTMLElement;
        readonly view: { readonly hasFocus: boolean };
      } | null;
      readonly box?: { readonly el: HTMLElement; discard(): Promise<void> };
    }>;
  };
  __restoreNative?: () => void;
}

const BOXES: readonly Box[] = [
  { name: "title", kind: "field", shape: "line" },
  { name: "short field", kind: "field", shape: "short" },
  { name: "long field", kind: "field", shape: "long" },
  { name: "long field in a tall dialog", kind: "field", shape: "long", height: "480px" },
  { name: "short composer", kind: "composer", shape: "short" },
  { name: "long composer", kind: "composer", shape: "long" },
  { name: "long composer in a tall dialog", kind: "composer", shape: "long", height: "480px" },
  { name: "title at rest", kind: "text", shape: "line" },
  { name: "short text at rest", kind: "text", shape: "short" },
  { name: "long text at rest", kind: "text", shape: "long", height: "480px" },
];
const PLAIN: readonly Box[] = BOXES.filter(({ kind }) => kind === "field").map(box => ({
  ...box,
  name: `plain ${box.name}`,
  plain: true,
}));
const TEXTS = { empty: "", "one line": "one line" } as const;
const THEMES = { default: null, "anuppuccin-dark": themes["anuppuccin-dark"] } as const;
const EDGE = 4;

export async function run(lab: LabHost, { check, note }: Reporter): Promise<void> {
  const looks: Record<string, unknown> = {};

  const dress = (theme: keyof typeof THEMES) =>
    lab.eval((values: Record<string, string> | null) => {
      document.body.removeAttribute("style");
      document.body.classList.toggle("theme-dark", values !== null);
      document.body.classList.toggle("theme-light", values === null);
      for (const [name, value] of Object.entries(values ?? {})) document.body.style.setProperty(name, value);
      return true;
    }, THEMES[theme]);

  const plain = (on: boolean) =>
    lab.eval((wanted: boolean) => {
      const w = globalThis as unknown as LabWindow;
      if (wanted) {
        const own = Object.getOwnPropertyDescriptor(w.app, "embedRegistry");
        w.__restoreNative = () => {
          if (own) Object.defineProperty(w.app, "embedRegistry", own);
        };
        Object.defineProperty(w.app, "embedRegistry", { value: undefined, configurable: true, writable: true });
      } else {
        w.__restoreNative?.();
      }
      w.__lab.lookAgain();
      return true;
    }, on);

  const lookAt = (id: number): Promise<Look> =>
    lab.eval((i: number) => {
      const held = (globalThis as unknown as LabWindow).__lab.held[i]!;
      const el = held.field?.el ?? held.box!.el;
      const { x, y, width, height } = el.getBoundingClientRect();
      const chain: Record<string, string> = {};
      for (const name of ["cm-editor", "cm-scroller", "cm-sizer", "cm-contentContainer", "cm-content"]) {
        const box = el.querySelector(`.${name}`)?.getBoundingClientRect();
        if (box) chain[name] = `${Math.round(box.width)} x ${Math.round(box.height)}`;
      }
      return { frame: { x, y, width, height }, chain };
    }, id);

  const calm = (id: number, text: string) =>
    lab.eval(
      async (i: number, value: string) => {
        const held = (globalThis as unknown as LabWindow).__lab.held[i]!;
        if (held.field && held.box?.el.classList.contains("orbit-text")) await held.box.discard();
        else if (held.field) held.field.text = value;
        (document.activeElement as HTMLElement | null)?.blur();
        return true;
      },
      id,
      text,
    );

  const written = (id: number) =>
    lab.eval((i: number) => {
      const { field } = (globalThis as unknown as LabWindow).__lab.held[i]!;
      const hit = document.activeElement;
      return {
        text: field?.text ?? null,
        kind: field?.kind ?? null,
        focus: field?.view.hasFocus ?? false,
        active: hit ? `${hit.tagName.toLowerCase()}.${hit.className}`.slice(0, 80) : "",
      };
    }, id);

  const visit = async (box: Box, theme: keyof typeof THEMES, width: number) => {
    const lost: unknown[] = [];
    for (const [state, text] of Object.entries(TEXTS)) {
      const id = await lab.eval((options: Record<string, unknown>) => (globalThis as unknown as LabWindow).__lab.open(options), {
        kind: box.kind,
        shape: box.shape,
        note: OTHERS,
        text,
        hint: "Write here",
        width: width <= 360 ? "344px" : "640px",
        ...(box.height ? { height: box.height } : {}),
        base: box.kind === "text" ? { text, revision: "1" } : undefined,
        draft: ["lab", "clicks", box.name, state, theme, String(width)],
      });
      await sleep(150);
      const before = await lookAt(id);
      looks[`${box.name}, ${state}, ${theme}, ${width}`] = before;
      const { frame } = before;
      const places = {
        "top left": { x: frame.x + EDGE, y: frame.y + EDGE },
        middle: { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 },
        "bottom right": { x: frame.x + frame.width - EDGE, y: frame.y + frame.height - EDGE },
      };
      for (const [place, at] of Object.entries(places)) {
        await calm(id, text);
        await sleep(20);
        await lab.clickAt(at, { wait: box.kind === "text" ? 150 : 40 });
        await lab.type("xy", 4);
        const now = await written(id);
        const held = now.focus && now.text !== null && now.text.includes("xy") && now.text.replace("xy", "") === text;
        if (!held || (box.plain && now.kind !== "plain")) lost.push({ state, place, ...now, look: before });
      }
      await calm(id, text);
      await lab.eval((i: number) => {
        (globalThis as unknown as LabWindow).__lab.close(i);
        return true;
      }, id);
      await sleep(30);
    }
    check(
      `${box.name}: a click at the top left, in the middle and at the bottom right starts writing, empty and with one line (${theme}, ${width} px)`,
      lost.length === 0,
      lost,
    );
  };

  try {
    for (const theme of ["default", "anuppuccin-dark"] as const) {
      await dress(theme);
      for (const width of [1440, 360] as const) {
        await lab.size(width, 860);
        for (const box of BOXES) await visit(box, theme, width);
      }
    }
    await dress("default");
    await plain(true);
    for (const width of [1440, 360] as const) {
      await lab.size(width, 860);
      for (const box of PLAIN) await visit(box, "default", width);
    }
  } finally {
    await plain(false);
    await dress("default");
    await lab.size(1280, 860);
    note("looks", looks);
  }
}
