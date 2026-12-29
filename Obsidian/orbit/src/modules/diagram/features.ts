import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"diagram.buttons","zh":"示意图悬停按钮、重绘命令与图片复制菜单","en":"Diagram hover buttons, redraw command and image copy menu","what":"Show corner hover buttons on diagrams for copying and full-size view, register the Redraw diagrams command and patch file-menu image copy."},
  {"id":"diagram.cache","zh":"示意图内存缓存","en":"In-memory diagram render cache","what":"Reuse already-drawn diagrams from an in-memory 4 MB content-addressed cache."},
  {"id":"diagram.check","zh":"检查示意图语法错误","en":"Check diagram syntax for errors","what":"Let scripts and agents verify whether each diagram in a note or text renders cleanly, reporting line and column numbers for errors."},
  {"id":"diagram.classes","zh":"内置示意图样式类与色盲友好配色","en":"Built-in diagram classes and color-blind-safe palette","what":"Provide ready-to-use accent, ok, warn, crit and muted node classes and an eight-color series palette distinguishable by color-blind readers."},
  {"id":"diagram.copy-any-image","zh":"将其他格式图片转为 PNG 后复制","en":"Copy non-PNG images by rasterizing to PNG","what":"Convert SVG, WebP, GIF, AVIF, BMP and TIFF attachments to PNG before placing them on the clipboard so Obsidian's Copy image menu works."},
  {"id":"diagram.copy-image","zh":"一键复制示意图为 PNG 图片","en":"Copy a diagram as a PNG image","what":"Copy any rendered diagram to the clipboard as a sharp PNG with its background from the corner button or full-size view."},
  {"id":"diagram.diagnostics","zh":"记录示意图渲染缓慢与失败诊断","en":"Log slow or failed diagram renders","what":"Record diagram renders taking 100 ms or longer and rendering failures without storing note content.","solo":"changed: keep diagnostic records local to this device","level":"advanced"},
  {"id":"diagram.fit","zh":"示意图随笔记栏宽自适应","en":"Fit diagrams to the note column width","what":"Scale diagrams to the note column width and redraw heatmaps whenever column width changes by more than 6%."},
  {"id":"diagram.folders","zh":"实时跟随的文件夹层级示意图","en":"Live folder map diagram block","what":"Render an orbit-folders block showing the vault or a subfolder tree that updates as folders change, supporting root, depth, agent, title and store options."},
  {"id":"diagram.full-view","zh":"全尺寸缩放查看示意图","en":"Full-size diagram viewer dialog","what":"Open a diagram in a full-size dialog supporting zoom, pan and fit via mouse, trackpad and keyboard."},
  {"id":"diagram.heatmap","zh":"热力图代码块","en":"Heatmap diagram block","what":"Turn compact text lines into a heatmap with scale, colors, labels and missing-value handling, reading both mermaid-heatmap and Personal heatmap fences."},
  {"id":"diagram.lazy","zh":"按需加载渲染器并优先绘制近视口示意图","en":"Lazy-load renderer and draw near-viewport diagrams first","what":"Load the diagram renderer when the first diagram appears and render diagrams within 300 px of the viewport, nearest first."},
  {"id":"diagram.no-trace","zh":"不改写笔记且卸载后无残留","en":"Leave notes untouched and isolate SVG IDs","what":"Never modify note files when rendering diagrams and isolate internal SVG IDs so multiple drawings never collide."},
  {"id":"diagram.pele","zh":"适配 Obsidian 内置 Pele 渲染器","en":"Wrap Obsidian's built-in Pele renderer cleanly","what":"Wrap Obsidian 1.15+'s Pele diagram renderer while active and restore it cleanly when the module is disabled."},
  {"id":"diagram.settings","zh":"示意图外观设置与全部重绘","en":"Diagram appearance settings and redraw all","what":"Configure Orbit diagram theme, full-size button, fit toggle (hidden on Pele) and Reset in Settings, and redraw every open diagram on demand.","solo":"changed: omit team lock indicators"},
  {"id":"diagram.team-settings","zh":"团队共享示意图设置并即时生效","en":"Share team diagram settings with live apply","what":"Show shared diagram settings as locked for members when Orbit Sync distributes them and apply updated values immediately.","solo":"hidden","level":"advanced"},
  {"id":"diagram.theme","zh":"示意图跟随主题明暗配色","en":"Theme-aware diagram colors and fonts","what":"Apply the active Obsidian light or dark theme colors and fonts to Mermaid diagrams without needing to redraw them."},
] as const satisfies readonly Feature<"diagram">[];
