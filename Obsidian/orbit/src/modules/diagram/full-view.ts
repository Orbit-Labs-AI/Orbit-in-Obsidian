import type { SaveAs } from "../../contracts/services.ts";
import { isolateSvgIds, parseViewBox } from "../../shared/diagram/svg.ts";
import { asWritten, Button, fill, h, mount, Native, openDialog, state, toast, UnfoldingAction, type From, type Screens, type Words } from "../../ui/index.ts";

const ZOOM_STYLES = ["width", "height", "max-width", "margin", "display", "cursor", "user-select", "touch-action", "outline", "opacity"] as const;

export const FULL_VIEW_ICONS = { zoomOut: "zoom-out", zoomIn: "zoom-in", copy: "copy", save: "download" } as const;
const FOLLOWS = 4;

export const DIAGRAM_WORDS = {
  title: ["示意图", "Diagram"],
  controls: ["示意图视图控制", "Diagram viewer controls"],
  zoomOut: ["缩小", "Zoom out"],
  zoomIn: ["放大", "Zoom in"],
  copyImage: ["复制图片", "Copy image"],
  saveImage: ["保存图片", "Save image"],
  copied: ["已复制图片到剪贴板", "Image copied to clipboard"],
  copyFailed: ["无法复制图片到剪贴板", "Unable to copy image to clipboard"],
  saved: ["已保存图片：{name}", "Saved image: {name}"],
  savedPlain: ["已保存图片", "Image saved"],
  saveFailed: ["无法保存图片", "Unable to save image"],
} as const satisfies Record<string, Words>;

export interface DiagramFullViewDeps {
  readonly ui: Screens;
  readonly copySvg: (svg: SVGSVGElement) => Promise<boolean>;
  readonly exportSvgPng: (svg: SVGSVGElement) => Promise<Uint8Array | null>;
  readonly saveAs?: () => SaveAs | null;
}

const clampScale = (s: number) => (Number.isFinite(s) && s > 0 ? Math.min(8, Math.max(0.1, s)) : 1);

function parseSvgNode(doc: Document, html: string): SVGSVGElement | null {
  const Parser = doc.defaultView?.DOMParser ?? (typeof DOMParser !== "undefined" ? DOMParser : null);
  if (!Parser || !doc.importNode) return null;
  const node = new Parser().parseFromString(html, "text/html").body?.firstElementChild;
  return node ? (doc.importNode(node, true) as unknown as SVGSVGElement) : null;
}

/** The name of the note or the heading that the picture stands below. */
function headingAbove(svg: SVGSVGElement): string {
  const page = svg.closest(".markdown-source-view, .markdown-preview-view"), all = page?.querySelectorAll(".inline-title, h1, h2, h3, h4, h5, h6, .HyperMD-header") ?? [];
  return [...all].filter(one => one.compareDocumentPosition(svg) & FOLLOWS).at(-1)?.textContent?.replace(/^\s*#{1,6}\s/, "") ?? "";
}

function titleOfSvg(svg: SVGSVGElement): { readonly words: Words; readonly stem: string } {
  const own = svg.querySelector(":scope > title, .pele-title, .orbit-diagrams-heat-title")?.textContent;
  for (const raw of [own, headingAbove(svg)]) {
    const clean = raw?.replace(/\s+/g, " ").trim();
    if (clean && clean.length <= 80) return { words: asWritten(clean), stem: clean };
  }
  return { words: DIAGRAM_WORDS.title, stem: "diagram" };
}

function suggestedPngName(stem: string): string {
  const safe = stem.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^[. ]+|[. ]+$/g, "");
  return `${safe || "diagram"}.png`;
}

function downloadPngBlob(doc: Document, win: (Window & { readonly URL?: typeof URL }) | null, fileName: string, png: Uint8Array): void {
  const URLApi = win?.URL ?? (typeof URL !== "undefined" ? URL : null);
  if (typeof URLApi?.createObjectURL !== "function") throw new Error("Blob download is unavailable.");
  const copy = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
  const url = URLApi.createObjectURL(new Blob([copy], { type: "image/png" }));
  const link = doc.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  doc.body?.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    void Promise.resolve().then(() => URLApi.revokeObjectURL?.(url));
  }
}

let openSeq = 0;

function serializeSvg(doc: Document, svg: SVGSVGElement): string | null {
  const Ser = doc.defaultView?.XMLSerializer ?? (typeof XMLSerializer !== "undefined" ? XMLSerializer : null);
  return Ser ? new Ser().serializeToString(svg) : null;
}

function cloneSvgForStage(doc: Document, svg: SVGSVGElement): { readonly node: SVGSVGElement; readonly w: number; readonly h: number } {
  const prefix = `orbit-full-${Date.now().toString(36)}-${++openSeq}`;
  const raw = serializeSvg(doc, svg);
  const cloned = (raw ? parseSvgNode(doc, isolateSvgIds(raw, prefix)) : null) ?? (svg.cloneNode(true) as SVGSVGElement);
  const vb = parseViewBox(svg.getAttribute("viewBox"));
  const keep = vb !== null && (vb.x !== 0 || vb.y !== 0);
  const dim = (attr: "width" | "height", fb: number) => Math.max(
    1,
    keep
      ? (attr === "width" ? vb.w : vb.h)
      : (Number.parseFloat(svg.getAttribute(attr) ?? "") || (attr === "width" ? vb?.w || svg.clientWidth : vb?.h || svg.clientHeight) || fb),
  );
  const w = dim("width", 400);
  const h = dim("height", 300);
  cloned.setAttribute("viewBox", keep ? `${vb.x} ${vb.y} ${vb.w} ${vb.h}` : `0 0 ${w} ${h}`);
  for (const prop of ZOOM_STYLES) cloned.style?.removeProperty?.(prop);
  cloned.removeAttribute("tabindex");
  cloned.setAttribute("width", String(w));
  cloned.setAttribute("height", String(h));
  return { node: cloned, w, h };
}

export function createDiagramFullView(deps: DiagramFullViewDeps) {
  let active: ReturnType<typeof openDialog> = null;

  function close(): void {
    if (active?.open) active.close("owner");
    active = null;
  }

  function open(svg: SVGSVGElement): ReturnType<typeof openDialog> {
    if (active?.open) active.close("replaced");
    const { words, stem } = titleOfSvg(svg);
    const seq = ++openSeq;

    const layer = openDialog(deps.ui.here, deps.ui.host.life, {
      key: "diagram:full-view",
      title: words,
      width: "full",
      start: {},
      onClose: () => { if (active === layer) active = null; },
      draw: form => h(Native, {
        key: `diagram-full-${seq}`,
        mount: (el, life) => {
          el.classList.add("orbit-diagram-fullview");
          const doc = el.ownerDocument;
          const win = doc.defaultView;
          const stage = doc.createElement("div");
          stage.className = "orbit-diagrams-stage";
          stage.tabIndex = -1;
          stage.setAttribute("data-first", "");
          el.appendChild(stage);

          const cloned = cloneSvgForStage(doc, svg);
          stage.appendChild(cloned.node);

          let scale = 1, x = 0, y = 0, manual = false;
          const percent = state(100);
          const box = () => stage.getBoundingClientRect();
          const apply = () => { cloned.node.style.transform = `translate(${x}px, ${y}px) scale(${scale})`; percent.value = Math.round(scale * 100); };
          const place = (nextScale: number, user = true) => {
            if (user) manual = true;
            const r = box();
            scale = clampScale(nextScale);
            x = (r.width - cloned.w * scale) / 2;
            y = (r.height - cloned.h * scale) / 2;
            apply();
          };
          const fitView = (user = false) => {
            if (user) manual = false;
            const r = box();
            const target = r.width > 32 && r.height > 32 ? Math.min((r.width - 32) / cloned.w, (r.height - 32) / cloned.h, 2) : 1;
            place(target, false);
          };
          const zoom = (factor: number, cx?: number, cy?: number) => {
            if (!Number.isFinite(factor) || factor <= 0) return;
            manual = true;
            const r = box();
            const before = clampScale(scale);
            const next = clampScale(before * factor);
            const ox = cx ?? r.width / 2;
            const oy = cy ?? r.height / 2;
            x = ox - (ox - x) * (next / before);
            y = oy - (oy - y) * (next / before);
            scale = next;
            apply();
          };

          const pts = new Map<number, { x: number; y: number }>();
          let drag: { x: number; y: number } | null = null;
          let pinch: { d: number; s: number } | null = null;
          const sync = () => {
            const v = [...pts.values()];
            drag = v.length === 1 ? { x: v[0]!.x - x, y: v[0]!.y - y } : null;
            pinch = v.length === 2 ? { d: Math.hypot(v[0]!.x - v[1]!.x, v[0]!.y - v[1]!.y) || 1, s: scale } : null;
          };
          const end = (e: PointerEvent) => {
            pts.delete(e.pointerId);
            sync();
            if (!pts.size) stage.classList.remove("is-dragging");
          };
          life.on(stage, "wheel", e => {
            e.preventDefault();
            const b = stage.getBoundingClientRect();
            zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX - b.left, e.clientY - b.top);
          }, { passive: false });
          life.on(stage, "pointerdown", e => {
            pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
            try { stage.setPointerCapture?.(e.pointerId); } catch {}
            stage.classList.add("is-dragging");
            sync();
          });
          life.on(stage, "pointermove", e => {
            if (!pts.has(e.pointerId)) return;
            pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (pinch && pts.size === 2) {
              const [a, b] = [...pts.values()];
              const r = stage.getBoundingClientRect();
              zoom((pinch.s * (Math.hypot(a!.x - b!.x, a!.y - b!.y) / pinch.d)) / scale, (a!.x + b!.x) / 2 - r.left, (a!.y + b!.y) / 2 - r.top);
            } else if (drag) {
              manual = true;
              x = e.clientX - drag.x;
              y = e.clientY - drag.y;
              apply();
            }
          });
          life.on(stage, "pointerup", end);
          life.on(stage, "pointercancel", end);
          /** Between the real size and the whole picture. */
          const turn = () => { if (Math.abs(scale - 1) < 0.01) fitView(true); else place(1, true); };
          life.on(stage, "dblclick", turn);

          life.on(form.layer.element, "keydown", e => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
            if (tag === "input" || tag === "textarea" || tag === "select") return;
            if (e.key === "=" || e.key === "+") { e.preventDefault(); zoom(1.25); }
            else if (e.key === "-") { e.preventDefault(); zoom(0.8); }
            else if (e.key === "0") { e.preventDefault(); fitView(true); }
            else if (e.key === "1") { e.preventDefault(); place(1, true); }
          });

          const sourceSvg = () => (svg.isConnected ? svg : cloned.node);
          const onCopy = async () => {
            const ok = await deps.copySvg(sourceSvg());
            toast(deps.ui.here, { key: "diagram:copy", text: ok ? DIAGRAM_WORDS.copied : DIAGRAM_WORDS.copyFailed, tone: ok ? "ink" : "crit" });
          };
          const onSave = async (from: From) => {
            try {
              const png = await deps.exportSvgPng(sourceSvg());
              if (!png || !png.length) {
                toast(deps.ui.here, { key: "diagram:save", text: DIAGRAM_WORDS.saveFailed, tone: "crit" });
                return;
              }
              const fileName = suggestedPngName(stem);
              const svc = deps.saveAs?.();
              const gesture = deps.ui.pressed(from.event);
              if (svc && gesture) {
                const saved = await svc.save(fileName, png, gesture);
                if (saved === null) return;
                toast(deps.ui.here, { key: "diagram:save", text: fill(DIAGRAM_WORDS.saved, { name: saved }) });
                return;
              }
              downloadPngBlob(doc, win, fileName, png);
              toast(deps.ui.here, { key: "diagram:save", text: DIAGRAM_WORDS.savedPlain });
            } catch {
              toast(deps.ui.here, { key: "diagram:save", text: DIAGRAM_WORDS.saveFailed, tone: "crit" });
            }
          };

          const barLabel = doc.createElement("span");
          barLabel.id = `orbit-diagram-controls-${seq}`;
          barLabel.className = "orbit-sr-only";
          const bar = doc.createElement("div");
          bar.className = "orbit-diagrams-zoombar";
          bar.setAttribute("role", "toolbar");
          bar.setAttribute("aria-labelledby", barLabel.id);
          bar.appendChild(barLabel);
          el.appendChild(bar);
          life.effect(() => {
            const lang = deps.ui.host.language.value;
            barLabel.textContent = lang === "zh" ? DIAGRAM_WORDS.controls[0] : DIAGRAM_WORDS.controls[1];
          });

          const controls = mount(deps.ui.host, bar, () => [
            h(UnfoldingAction, { key: "zoom-out", icon: FULL_VIEW_ICONS.zoomOut, label: DIAGRAM_WORDS.zoomOut, words: "icon", tone: "quiet", onPress: () => zoom(0.8) }),
            h(Button, { key: "scale", label: asWritten(`${percent.value}%`), onPress: turn }),
            h(UnfoldingAction, { key: "zoom-in", icon: FULL_VIEW_ICONS.zoomIn, label: DIAGRAM_WORDS.zoomIn, words: "icon", tone: "quiet", onPress: () => zoom(1.25) }),
            h(UnfoldingAction, { key: "copy", icon: FULL_VIEW_ICONS.copy, label: DIAGRAM_WORDS.copyImage, words: "icon", tone: "quiet", onPress: onCopy }),
            h(UnfoldingAction, { key: "save", icon: FULL_VIEW_ICONS.save, label: DIAGRAM_WORDS.saveImage, words: "icon", tone: "quiet", onPress: onSave }),
          ]);
          life.own(controls.end);
          life.size(stage, () => { if (!manual) fitView(false); });
          life.frame(() => fitView(false));
        },
      }),
    });

    active = layer;
    return layer;
  }

  return { open, close };
}
