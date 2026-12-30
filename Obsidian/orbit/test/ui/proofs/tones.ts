import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
const TEXT = ["ink", "soft", "here", "link", "crit", "warn", "good", "ai"];

/** The least contrast of every tone on the page, in a menu and in a dialog, at rest and below a pointer, as the engine itself mixes them. */
const measure = (screen: Screen, old: boolean) => screen.run(async (TEXT: string[], old: boolean) => {
  const themes = await (await fetch("/test/ui/host/themes.json")).json() as Record<string, Record<string, string>>, before = [document.body.className, document.body.style.cssText];
  const sheet = document.querySelector<HTMLLinkElement>("link[href='/styles.css']")!, plain = document.createElement("style");
  if (old) { plain.textContent = (await (await fetch("/styles.css")).text()).replaceAll("@supports (color: oklch(from red", "@supports (color: missing(from red"); sheet.disabled = true; document.head.append(plain); }
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  const paint = (...colours: string[]) => { for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const light = (rgb: number[]) => { const [r, g, b] = rgb.map(value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a: number[], b: number[]) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (high + 0.05) / (low + 0.05); };
  const surfaces = [["orbit orbit-root", ""], ["orbit orbit-layer", "popover"], ["orbit orbit-layer", "dialog"]].map(([name, kind]) => { const element = document.createElement("div"), probe = document.createElement("i"); element.className = name!; element.dataset.kind = kind!; element.append(probe); document.body.append(element); return { kind: kind || "page", element, probe }; });
  const low: string[] = [], least: Record<string, number> = {};
  for (const [theme, values] of Object.entries(themes)) {
    document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
    document.body.style.cssText = Object.entries(values).map(([key, value]) => `${key}:${value}`).join(";");
    for (const { kind, probe } of surfaces) {
      const of = (value: string) => { probe.style.color = ""; probe.style.color = value; return getComputedStyle(probe).color; };
      const page = of("var(--background-primary)"), ground = paint(page, of("var(--orbit-ground)")), near = paint(page, of("var(--orbit-ground)"), of("var(--orbit-near)")), touched = paint(page, of("var(--orbit-ground)"), of("var(--orbit-touched)")), chosen = paint(page, of("var(--orbit-ground)"), of("var(--orbit-chosen)"));
      const told = (name: string, value: number, need: number) => { least[name] = Math.min(least[name] ?? 99, value); if (value < need) low.push(`${theme} ${kind} ${name} ${value.toFixed(2)}`); };
      for (const name of TEXT) { const tone = paint(of(`var(--orbit-${name})`)); told(name, contrast(tone, ground), 4.5); told(`${name} below a pointer`, contrast(tone, near), 4.5); told(`${name} on a flat button below a pointer`, contrast(tone, touched), 4.5); if (["ink", "soft", "here"].includes(name)) told(`${name} on what is chosen`, contrast(tone, chosen), 4.5); }
      told("the line below a word", contrast(paint(of("var(--orbit-pen)")), ground), 3);
      told("focus", contrast(paint(page, of("var(--orbit-focus)")), ground), 3);
    }
  }
  for (const { element } of surfaces) element.remove();
  plain.remove(); sheet.disabled = false;
  [document.body.className, document.body.style.cssText] = before as [string, string];
  return { low, least: Object.fromEntries(Object.entries(least).map(([name, value]) => [name, value.toFixed(2)])), themes: Object.keys(themes).length };
}, TEXT, old);

const blockedContrast = async (screen: Screen, state: "rest" | "hover" | "active") => {
  await screen.run(() => {
    const stage = document.createElement("div");
    stage.id = "blocked-probe";
    stage.style.cssText = "position:fixed;left:20px;top:20px;z-index:9999;display:flex;gap:8px;padding:12px";
    stage.className = "orbit orbit-root";
    const mk = (tag: string, cls: string, attrs: Record<string, string>, text: string) => {
      const el = document.createElement(tag);
      el.className = cls;
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      el.textContent = text;
      stage.append(el);
      return el;
    };
    mk("button", "orbit orbit-button", { type: "button", "data-tone": "main", "data-blocked": "", "aria-disabled": "true" }, "Create");
    mk("button", "orbit orbit-button", { type: "button", "data-tone": "danger", "data-blocked": "", "aria-disabled": "true" }, "Delete");
    mk("button", "orbit orbit-button", { type: "button", "data-tone": "main" }, "Ready");
    const composer = document.createElement("div");
    composer.className = "orbit-composer";
    const foot = document.createElement("div");
    foot.className = "orbit-composer-foot";
    const cta = document.createElement("button");
    cta.type = "button";
    cta.className = "mod-cta";
    cta.disabled = true;
    cta.textContent = "Comment";
    const ctaReady = document.createElement("button");
    ctaReady.type = "button";
    ctaReady.className = "mod-cta";
    ctaReady.textContent = "Post";
    const quiet = document.createElement("button");
    quiet.disabled = true;
    quiet.textContent = "Comment";
    foot.append(cta, ctaReady, quiet);
    composer.append(foot);
    stage.append(composer);
    document.body.append(stage);
  });
  const targets = ["#blocked-probe > button:nth-child(1)", "#blocked-probe > button:nth-child(2)", "#blocked-probe .orbit-composer button.mod-cta:disabled"];
  const low: string[] = [];
  for (const selector of targets) {
    if (state === "hover" || state === "active") {
      const pt = await screen.at(selector);
      await screen.move(pt);
      if (state === "active") await screen.mouse("mousePressed", pt);
    }
    const found = await screen.run(async (selector: string, state: string) => {
      const themes = await (await fetch("/test/ui/host/themes.json")).json() as Record<string, Record<string, string>>;
      const before = [document.body.className, document.body.style.cssText];
      const stage = document.querySelector<HTMLElement>("#blocked-probe")!;
      const btn = document.querySelector<HTMLElement>(selector)!;
      const ready = document.querySelector<HTMLElement>(selector.includes("mod-cta") ? "#blocked-probe .orbit-composer button.mod-cta:not(:disabled)" : "#blocked-probe > button:nth-child(3)")!;
      const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
      const paint = (...colours: string[]) => { for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const blend = (top: number[], under: number[], alpha: number) => top.map((c, i) => Math.round(c * alpha + under[i]! * (1 - alpha)));
      const light = (rgb: number[]) => { const [r, g, b] = rgb.map(v => { const p = v / 255; return p <= 0.04045 ? p / 12.92 : ((p + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const contrast = (a: number[], b: number[]) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05); };
      const diff = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
      const problems: string[] = [];
      for (const kind of ["", "dialog"] as const) {
        stage.className = kind ? "orbit orbit-layer" : "orbit orbit-root";
        stage.dataset.kind = kind;
        for (const [theme, values] of Object.entries(themes)) {
          document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
          document.body.style.cssText = Object.entries(values).map(([k, v]) => `${k}:${v}`).join(";");
          const style = getComputedStyle(btn), readyStyle = getComputedStyle(ready), rootStyle = getComputedStyle(stage);
          if (btn.matches(".mod-cta")) {
            const quiet = getComputedStyle(stage.querySelector(".orbit-composer-foot > :last-child")!);
            if (["background-color", "color", "font-size", "font-weight", "opacity"].some(p => quiet.getPropertyValue(p) !== style.getPropertyValue(p))) {
              problems.push(`${theme} ${kind || "page"} ${state}: empty task comment and reply look different`);
            }
          }
          const page = getComputedStyle(document.body).backgroundColor;
          const ground = paint(page, rootStyle.getPropertyValue("--orbit-ground").trim() || page);
          const op = parseFloat(style.opacity);
          const rawBg = paint(page, rootStyle.getPropertyValue("--orbit-ground").trim() || page, style.backgroundColor);
          const bg = op < 1 ? blend(rawBg, ground, op) : rawBg;
          const rawFg = paint(page, rootStyle.getPropertyValue("--orbit-ground").trim() || page, style.backgroundColor, style.color);
          const fg = op < 1 ? blend(rawFg, ground, op) : rawFg;
          const cr = contrast(fg, bg);
          if (cr < 4.5) problems.push(`${theme} ${kind || "page"} ${state} ${btn.textContent}: contrast ${cr.toFixed(2)}`);
          const readyBg = paint(page, rootStyle.getPropertyValue("--orbit-ground").trim() || page, readyStyle.backgroundColor);
          if (diff(bg, readyBg) < 25) problems.push(`${theme} ${kind || "page"} ${state} ${btn.textContent}: looks like ready (${bg} vs ${readyBg})`);
        }
      }
      [document.body.className, document.body.style.cssText] = before as [string, string];
      return problems;
    }, selector, state);
    if (state === "active") await screen.mouse("mouseReleased", await screen.at(selector));
    low.push(...found);
  }
  await screen.move({ x: 1, y: 1 });
  await screen.run(() => { document.querySelector("#blocked-probe")?.remove(); });
  return low;
};

export const tones: readonly Proof[] = [
  { name: "picker names and quoted passages use their own text direction inside a left-to-right view", async run({ screen }) {
    await screen.run(() => {
      const value = orbit.state(""), query = orbit.state("");
      orbit.stand("bidi", () => [
        orbit.h(orbit.Picker, {
          label: ["负责人", "Assignee"], kind: "people", workspace: "team", value, inline: true, inlineQuery: query, onPick() {},
          options: [{ id: "one", label: ["أمل", "أمل"], person: { name: "أمل", kind: "person" } }],
        }),
        orbit.h(orbit.Thread, {
          label: ["讨论", "Discussion"],
          entries: [{ id: "one", anchor: { passage: "مرحبا!" }, body: { key: "one", draw(el: HTMLElement) { el.textContent = "Reply"; } } }],
        }),
      ], "width:420px;height:480px;overflow:auto");
    });
    await screen.rest();
    for (const selector of [".orbit-picker-list-title .orbit-person-mark-name", ".orbit-thread-quote-text"]) {
      assert.equal(await screen.run((s: string) => getComputedStyle(document.querySelector(`#bidi ${s}`)!).unicodeBidi, selector), "plaintext", selector);
    }
  } },
  { name: "every tone can be read on every ground of all recorded themes, also below a pointer", async run({ screen }) {
    const { low, themes } = await measure(screen, false);
    assert.deepEqual(low, []);
    assert.ok(themes >= 14);
  } },
  { name: "every tone can be read where the engine can't limit its lightness", async run({ screen }) {
    assert.deepEqual((await measure(screen, true)).low, []);
  } },
  { name: "a main or danger button that is not ready stays readable (4.5 to 1) at rest, under pointer and when pressed across all recorded themes", async run({ screen }) {
    const failures = [
      ...await blockedContrast(screen, "rest"),
      ...await blockedContrast(screen, "hover"),
      ...await blockedContrast(screen, "active"),
    ];
    assert.deepEqual(failures, []);
  } },
  { name: "in Orbit's own look a field sits in warm recessed paper/dark well with an ink focus ring, readable in dialog, settings and page", async run({ screen }) {
    const problems = await screen.run(async () => {
      const themes = await (await fetch("/test/ui/host/themes.json")).json() as Record<string, Record<string, string>>;
      const before = [document.body.className, document.body.style.cssText];
      const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
      const paint = (...colours: string[]) => { for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const light = (rgb: number[]) => { const [r, g, b] = rgb.map(v => { const p = v / 255; return p <= 0.04045 ? p / 12.92 : ((p + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const contrast = (a: number[], b: number[]) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05); };
      const out: string[] = [];
      for (const theme of ["orbit-light", "orbit-dark"] as const) {
        const values = themes[theme]!;
        document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
        document.body.style.cssText = Object.entries(values).map(([k, v]) => `${k}:${v}`).join(";");
        const s = getComputedStyle(document.body);
        const field = paint(s.getPropertyValue("--background-modifier-form-field").trim());
        const focus = paint(s.getPropertyValue("--background-modifier-border-focus").trim());
        const ink = paint(s.getPropertyValue("--text-normal").trim());
        const muted = paint(s.getPropertyValue("--text-muted").trim());
        const faint = paint(s.getPropertyValue("--text-faint").trim());
        if (theme === "orbit-light" && field[0] === 255 && field[1] === 255 && field[2] === 255) out.push("orbit-light field is pure white #fff");
        if (Math.max(...focus) - Math.min(...focus) > 20) out.push(`${theme} focus ring is bright/chromatic (${focus.join(",")})`);
        for (const [name, groundVar] of [["page", "--background-primary"], ["dialog", "--modal-background"], ["settings", "--background-primary"]] as const) {
          const ground = paint(s.getPropertyValue(groundVar).trim());
          const focusCr = contrast(focus, ground);
          if (focusCr < 3) out.push(`${theme} ${name} focus contrast ${focusCr.toFixed(2)}`);
        }
        for (const [label, col] of [["ink", ink], ["muted", muted], ["faint", faint]] as const) {
          const cr = contrast(col, field);
          if (cr < 4.5) out.push(`${theme} ${label} on field contrast ${cr.toFixed(2)}`);
        }
        if (contrast(focus, field) < 3) out.push(`${theme} focus on field contrast ${contrast(focus, field).toFixed(2)}`);
      }
      [document.body.className, document.body.style.cssText] = before as [string, string];
      return out;
    });
    assert.deepEqual(problems, []);
  } },
  { name: "the knob of a switch that is on contrasts at least 3 to 1 with its track in Orbit dark and all recorded themes", async run({ screen }) {
    const problems = await screen.run(async () => {
      const themes = await (await fetch("/test/ui/host/themes.json")).json() as Record<string, Record<string, string>>;
      const before = [document.body.className, document.body.style.cssText];
      const stage = document.createElement("div");
      stage.className = "orbit orbit-root";
      stage.innerHTML = '<div class="orbit orbit-switch" data-on=""><span class="orbit orbit-switch-track"><span class="orbit orbit-switch-thumb"></span></span></div>';
      document.body.append(stage);
      const track = stage.querySelector<HTMLElement>(".orbit-switch-track")!;
      const thumb = stage.querySelector<HTMLElement>(".orbit-switch-thumb")!;
      const probe = document.body.appendChild(document.createElement("i"));
      const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
      const paint = (...colours: string[]) => { for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const light = (rgb: number[]) => { const [r, g, b] = rgb.map(v => { const p = v / 255; return p <= 0.04045 ? p / 12.92 : ((p + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const contrast = (a: number[], b: number[]) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05); };
      const of = (v: string) => { probe.style.color = ""; probe.style.color = v; return getComputedStyle(probe).color; };
      const out: string[] = [];
      for (const [theme, values] of Object.entries(themes)) {
        document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
        document.body.style.cssText = Object.entries(values).map(([k, v]) => `${k}:${v}`).join(";");
        const page = getComputedStyle(document.body).backgroundColor;
        const tr = paint(page, getComputedStyle(track).backgroundColor);
        const th = paint(page, getComputedStyle(track).backgroundColor, getComputedStyle(thumb).backgroundColor);
        const cr = contrast(th, tr);
        if (cr < 3) out.push(`${theme} orbit switch knob: ${cr.toFixed(2)}`);
        if (theme === "orbit-dark" || theme === "orbit-light") {
          const obsTrack = paint(page, of("var(--interactive-accent)"));
          const obsThumb = paint(page, of("var(--interactive-accent)"), of("var(--toggle-thumb-color)"));
          const obsCr = contrast(obsThumb, obsTrack);
          if (obsCr < 3) out.push(`${theme} obsidian toggle knob: ${obsCr.toFixed(2)}`);
        }
      }
      stage.remove();
      probe.remove();
      [document.body.className, document.body.style.cssText] = before as [string, string];
      return out;
    });
    assert.deepEqual(problems, []);
  } },
  { name: "in the drawer of a phone our ground is the one of the drawer, in every recorded theme", async run({ screen }) {
    assert.deepEqual(await screen.run(async () => {
      const themes = await (await fetch("/test/ui/host/themes.json")).json() as Record<string, Record<string, string>>, before = document.body.style.cssText, out: string[] = [], drawer = document.body.appendChild(Object.assign(document.createElement("div"), { className: "workspace-drawer", innerHTML: '<div class="orbit orbit-root"><i class="orbit" style="background:var(--orbit-ground)"></i><i class="orbit" style="background:var(--mobile-sidebar-background)"></i></div>' })), [ours, theirs] = drawer.querySelectorAll("i");
      for (const [theme, values] of Object.entries(themes)) {
        document.body.style.cssText = Object.entries(values).map(([key, value]) => `${key}:${value}`).join(";");
        if (getComputedStyle(ours!).backgroundColor !== getComputedStyle(theirs!).backgroundColor) out.push(theme);
      }
      drawer.remove();
      document.body.style.cssText = before;
      return out;
    }), []);
  } },
  { name: "a rich field has one underline that takes the accent while writing; a composer has no frame or fill", async run({ screen }) {
    const problems = await screen.run(async () => {
      const themes = await (await fetch("/test/ui/host/themes.json")).json() as Record<string, Record<string, string>>;
      const before = [document.body.className, document.body.style.cssText];
      const stage = document.createElement("div");
      stage.className = "orbit orbit-layer";
      stage.dataset.kind = "dialog";
      stage.style.cssText = "position:fixed;left:20px;top:20px;width:420px;padding:16px";
      stage.innerHTML = [
        '<div class="orbit-composer"><div class="orbit-composer-frame"><div class="orbit-field" data-shape="short"><div class="cm-editor cm-focused"><div class="cm-scroller"><div class="cm-content" contenteditable="true">Comment</div></div></div></div></div></div>',
        '<div class="orbit-composer"><div class="orbit-composer-frame"><div class="orbit-field" data-shape="short"><textarea>Fallback</textarea></div></div></div>',
        '<div class="orbit-text is-edited" data-shape="long"><div class="orbit-field" data-shape="long"><div class="cm-editor cm-focused"><div class="cm-scroller"><div class="cm-content" contenteditable="true">Description</div></div></div></div></div>',
        '<div class="orbit-dialog-title"><div class="orbit-field" data-shape="line"><div class="cm-editor cm-focused"><div class="cm-scroller"><div class="cm-content" contenteditable="true">Title</div></div></div></div></div>',
      ].join("");
      document.body.append(stage);
      const out: string[] = [];
      for (const theme of ["orbit-light", "orbit-dark", "default-light", "default-dark"] as const) {
        document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
        document.body.style.cssText = Object.entries(themes[theme]!).map(([k, v]) => `${k}:${v}`).join(";");
        for (const [label, sel, innerSel] of [
          ["comment-cm", ".orbit-composer:nth-child(1) .orbit-field", ".cm-content"],
          ["comment-ta", ".orbit-composer:nth-child(2) .orbit-field", "textarea"],
          ["task-desc", ".orbit-text.is-edited .orbit-field", ".cm-content"],
        ] as const) {
          const field = stage.querySelector<HTMLElement>(sel)!;
          const inner = field.querySelector<HTMLElement>(innerSel)!;
          (document.activeElement as HTMLElement | null)?.blur();
          const fs = getComputedStyle(field), clear = "rgba(0, 0, 0, 0)";
          const underline = (focused: boolean) => {
            if (fs.boxShadow !== "none") out.push(`${theme} ${label}: outer shadow ${fs.boxShadow}`);
            if (field.matches(".orbit-composer-frame > .orbit-field")) {
              if (fs.backgroundColor !== clear || fs.backgroundImage !== "none") out.push(`${theme} ${label}: composer fill`);
              if (fs.borderWidth !== "0px") out.push(`${theme} ${label}: a line inside the composer`);
              return getComputedStyle(field.parentElement!).borderColor;
            }
            if (fs.borderTopColor !== clear) out.push(`${theme} ${label}: frame ${fs.borderTopColor}`);
            if (!fs.backgroundImage.startsWith("linear-gradient") || !fs.backgroundSize.includes(focused ? "2px" : "1px")) out.push(`${theme} ${label}: missing field underline`);
            return fs.backgroundImage;
          };
          const rest = underline(false);
          inner.focus();
          if (underline(true) === rest) out.push(`${theme} ${label}: the line does not show where one writes`);
          for (const child of [field.querySelector<HTMLElement>(".cm-editor"), inner].filter(Boolean) as HTMLElement[]) {
            const cs = getComputedStyle(child);
            if (parseFloat(cs.borderTopWidth) > 0) out.push(`${theme} ${label} ${child.tagName}: inner border ${cs.borderTopWidth}`);
            if (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) out.push(`${theme} ${label} ${child.tagName}: inner outline ${cs.outline}`);
            if (cs.boxShadow !== "none") out.push(`${theme} ${label} ${child.tagName}: inner shadow ${cs.boxShadow}`);
          }
        }
        const titleField = stage.querySelector<HTMLElement>(".orbit-dialog-title .orbit-field")!;
        titleField.querySelector<HTMLElement>(".cm-content")!.focus();
        if (getComputedStyle(titleField).backgroundImage !== "none") out.push(`${theme} title field should stay bare`);
      }
      stage.remove();
      [document.body.className, document.body.style.cssText] = before as [string, string];
      return out;
    });
    assert.deepEqual(problems, []);
  } },
  { name: "two main buttons that can be pressed look the same everywhere across all recorded themes", async run({ screen }) {
    const problems = await screen.run(async () => {
      const themes = await (await fetch("/test/ui/host/themes.json")).json() as Record<string, Record<string, string>>;
      const before = [document.body.className, document.body.style.cssText];
      const stage = document.createElement("div");
      stage.className = "orbit orbit-layer";
      stage.dataset.kind = "dialog";
      stage.style.cssText = "position:fixed;left:20px;top:20px;display:flex;gap:12px;padding:16px";
      stage.innerHTML = '<button type="button" class="orbit orbit-button" data-tone="main">Create</button><div class="orbit orbit-root"><div class="orbit-composer"><div class="orbit-composer-foot"><button type="button" class="mod-cta">Reply</button></div></div></div>';
      document.body.append(stage);
      const orbitMain = stage.querySelector<HTMLElement>('.orbit-button[data-tone="main"]')!;
      const composerMain = stage.querySelector<HTMLElement>(".orbit-composer button.mod-cta")!;
      const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
      const paint = (...colours: string[]) => { for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const light = (rgb: number[]) => { const [r, g, b] = rgb.map(v => { const p = v / 255; return p <= 0.04045 ? p / 12.92 : ((p + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const contrast = (a: number[], b: number[]) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05); };
      const out: string[] = [];
      for (const [theme, values] of Object.entries(themes)) {
        document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
        document.body.style.cssText = Object.entries(values).map(([k, v]) => `${k}:${v}`).join(";");
        const a = getComputedStyle(orbitMain), b = getComputedStyle(composerMain);
        const page = getComputedStyle(document.body).backgroundColor;
        const aBg = paint(page, a.backgroundColor), bBg = paint(page, b.backgroundColor);
        const aFg = paint(page, a.backgroundColor, a.color), bFg = paint(page, b.backgroundColor, b.color);
        if (aBg.join(",") !== bBg.join(",")) out.push(`${theme}: bg mismatch ${aBg} vs ${bBg}`);
        if (aFg.join(",") !== bFg.join(",")) out.push(`${theme}: fg mismatch ${aFg} vs ${bFg}`);
        if (a.fontWeight !== b.fontWeight) out.push(`${theme}: weight mismatch ${a.fontWeight} vs ${b.fontWeight}`);
        if (contrast(bFg, bBg) < 4.5) out.push(`${theme}: contrast ${contrast(bFg, bBg).toFixed(2)}`);
      }
      stage.remove();
      [document.body.className, document.body.style.cssText] = before as [string, string];
      return out;
    });
    assert.deepEqual(problems, []);
  } },
];
