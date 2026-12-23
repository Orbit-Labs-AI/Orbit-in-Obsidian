"use strict";
const SVG_NS = "http://www.w3.org/2000/svg";
const SERIES = Object.freeze({ light: ["#3b6ea5", "#c86d44", "#2e8b6f", "#b88a2a", "#9c5e82", "#3e7d4a", "#6558a6", "#b84b4b"], dark: ["#689cd2",
  "#d88762", "#4eb294", "#cfa548", "#c280a6", "#5ea36b", "#9287cf", "#d67272"] });
const STATUS = Object.freeze({ ok: "#2f8f5b", warn: "#c98a1c", serious: "#cc6c47", crit: "#c24444" });
const RAMPS = Object.freeze({ sequential: { light: ["#eaf1f8", "#b9d2eb", "#79a8d8", "#3e79b8", "#1f4775"], dark: ["#1f2a38", "#274e78", "#3b6ea5",
  "#76a8dc", "#c9e0f7"] }, diverging: { light: ["#2b66a3", "#8cb6e0", "#efeeea", "#e29d9a", "#ad3c39"], dark: ["#74a8dc", "#2a527c", "#353533",
  "#843d3b", "#df8a87"] } });
const NUM = "-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)";
const toHex = ({ r, g, b }) => "#" + [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
function parseColor(css) {
  const s = String(css || "").trim(), h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (h) { const n = parseInt(h[1].length === 3 ? h[1].replace(/./g, "$&$&") : h[1], 16);
  return {
    r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
    }
  const mixed = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.e-]+))?\s*\)$/i.exec(s);
  if (mixed) return { r: mixed[1] * 255, g: mixed[2] * 255, b: mixed[3] * 255, a: mixed[4] === undefined ? 1 : +mixed[4] };
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s);
  return m ? {
    r: +m[1], g: +m[2], b: +m[3], a: m[4] ? (m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1
  } : {
    r: 128, g: 128, b: 128, a: 1 };
}
const rgbOf = c => (typeof c === "string" ? parseColor(c) : c);
const mixHex = (a, b, t) => {
  const x = rgbOf(a), y = rgbOf(b), k = Math.min(1, Math.max(0, t));
  return toHex({ r: x.r + (y.r - x.r) * k, g: x.g + (y.g - x.g) * k, b: x.b + (y.b - x.b) * k });
  };
const lum = c => {
  const {
    r, g, b } = rgbOf(c), f = v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
const inkOn = (fill, dark, light) => {
  const l = lum(fill), c = x => (Math.max(l, lum(x)) + 0.05) / (Math.min(l, lum(x)) + 0.05);
  return c(dark) >= c(light) ? dark : light;
  };
const ramp = (stops, t) => {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x));
  return mixHex(stops[i], stops[i + 1], x - i);
  };
function readTheme(doc) {
  const dark = Boolean(doc?.body?.classList?.contains?.("theme-dark"));
  const def = {
    dark, bg: dark ? "#1e1e1e" : "#ffffff", text: dark ? "#dadada" : "#222222", muted: dark ? "#a8a8a8" : "#5c5c5c", faint: dark
      ? "#666666" : "#a8a8a8", accent: dark ? "#689cd2" : "#3b6ea5", font: "sans-serif" };
  if (!doc?.body || typeof doc.defaultView?.getComputedStyle !== "function") return def;
  const probe = doc.createElement("div"); probe.className = "markdown-rendered orbit-diagrams-probe"; doc.body.appendChild(probe);
  try {
    const cs = doc.defaultView.getComputedStyle(probe), rd = (v, fb) => {
      probe.style.color = fb;
      probe.style.color = `var(${v}, ${fb})`; return parseColor(cs.color); };
    probe.style.fontFamily = "var(--font-text, sans-serif)";
    return { dark, bg: rd("--background-primary", def.bg), text: rd("--text-normal", def.text), muted: rd("--text-muted", def.muted),
      faint: rd("--text-faint", def.faint), accent: rd("--color-accent", `var(--interactive-accent, ${def.accent})`), font: cs.fontFamily || "sans-serif" };
  } finally { probe.remove(); }
}
function buildPalette(theme) {
  const dark = Boolean(theme.dark), mode = dark ? "dark" : "light", bg = toHex(rgbOf(theme.bg)), flat = c => {
    const f = rgbOf(c);
    return mixHex(bg, f, f.a ?? 1);
    };
  const ink = flat(theme.text), ink2 = flat(theme.muted), ink3 = flat(theme.faint), accent = flat(theme.accent), shade = t => mixHex(bg, ink, t);
  const tone = c => ({ fill: mixHex(bg, c, dark ? 0.22 : 0.11), border: mixHex(bg, c, dark ? 0.65 : 0.56), ink: dark ? mixHex(c, "#ffffff",
    0.48) : mixHex(c, ink, 0.48), solid: c });
  return {
    dark, bg, ink, ink2, ink3, accent, font: theme.font || "sans-serif",
    node: shade(dark ? 0.08 : 0.035), nodeBorder: shade(dark ? 0.3 : 0.22), cluster: shade(dark ? 0.04 : 0.02), clusterBorder: shade(dark
      ? 0.18 : 0.13), line: shade(dark ? 0.52 : 0.46),
    tones: { accent: tone(accent), ok: tone(STATUS.ok), warn: tone(STATUS.warn), crit: tone(STATUS.crit) },
    muted: { fill: bg, border: shade(dark ? 0.32 : 0.26), ink: ink2 }, series: SERIES[mode], sequential: RAMPS.sequential[mode], diverging: RAMPS.diverging[mode],
    risk: [mixHex(bg, STATUS.ok, dark ? 0.34 : 0.26), mixHex(bg, STATUS.warn, dark ? 0.44 : 0.48), mixHex(bg, STATUS.serious, dark ? 0.54 : 0.6),
      mixHex(bg, STATUS.crit, dark ? 0.68 : 0.7)],
  };
}
function themeCss(p) {
  const tones = Object.entries(p.tones).map(([n,
    c]) => `.node.${n}>rect,.node.${n}>polygon,.node.${n}>circle,.node.${n}>ellipse,.node.${n}>path,.node.${n} .label-container{fill:${c.fill};stroke:${c.border};}.node.${n} .nodeLabel,.node.${n} text{color:${c.ink};fill:${c.ink};}`).join("");
  return `.label,.nodeLabel,.edgeLabel{font-family:${p.font};}.cluster rect{rx:8px;ry:8px;}${tones}.node.muted>rect,.node.muted>polygon,.node.muted .label-container{fill:${p.muted.fill};stroke:${p.muted.border};stroke-dasharray:4 3;}.node.muted .nodeLabel,.node.muted text{color:${p.muted.ink};fill:${p.muted.ink};}`;
}
function mermaidConfig(p) {
  const v = { darkMode: p.dark, background: p.bg, fontFamily: p.font, fontSize: "14px", primaryColor: p.node, primaryTextColor: p.ink,
    primaryBorderColor: p.nodeBorder, secondaryColor: p.tones.accent.fill, secondaryTextColor: p.ink, secondaryBorderColor: p.tones.accent.border,
    tertiaryColor: p.cluster, tertiaryTextColor: p.ink, tertiaryBorderColor: p.clusterBorder, mainBkg: p.node, nodeBorder: p.nodeBorder,
    textColor: p.ink, lineColor: p.line, clusterBkg: p.cluster, clusterBorder: p.clusterBorder, edgeLabelBackground: p.bg };
  p.series.forEach((c, i) => { v[`pie${i + 1}`] = c; });
  return { startOnLoad: false, securityLevel: "strict", theme: "base", darkMode: p.dark, fontFamily: p.font, fontSize: 14, htmlLabels: true,
    themeVariables: v, themeCSS: themeCss(p), flowchart: {
    useMaxWidth: false
  } };
}
const obsidianConfig = () => ({ startOnLoad: false, securityLevel: "strict", themeVariables: { fontFamily: "var(--font-mermaid)" },
  flowchart: { useMaxWidth: false }, sequence: { useMaxWidth: false } });
function withoutComment(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\"") quoted = !quoted;
    else if (!quoted && line.startsWith("%%", i)) return line.slice(0, i).trim();
  }
  return line.trim();
}
function splitList(body, line) {
  if (!String(body ?? "").trim()) return [];
  const out = [];
  let cur = "";
  let q = false;
  let any = false;
  for (const ch of body) {
    if (ch === "\"") {
      q = !q;
      any = true;
      continue;
    }
    if (ch === "," && !q) {
      out.push(any ? cur : cur.trim());
      cur = "";
      any = false;
      continue;
    }
    if (!q && !any && !cur && /\s/.test(ch)) continue;
    cur += ch;
  }
  if (q) throw new Error(`Heatmap line ${line}: unclosed quote.`);
  out.push(any ? cur : cur.trim());
  return out.map(s => s.replace(/\s+$/, ""));
}
const unquote = s => { const x = s.trim(); return x.length > 1 && x.startsWith("\"") && x.endsWith("\"") ? x.slice(1, -1) : x; };
function parseHeatmap(text) {
  const model = { title: "", columns: null, rows: [], scale: null, colors: "sequential", center: null, values: null, unit: "" };
  const scaleRe = new RegExp(`^scale\\s+(${NUM})\\s*-->\\s*(${NUM})$`, "i"), centerRe = new RegExp(`^center\\s+(${NUM})$`, "i");
  let started = false;
  String(text || "").split(/\r?\n/).forEach((raw, idx) => {
    const n = idx + 1, line = withoutComment(raw);
    if (!line) return;
    if (!started) { if (!/^heatmap\b/i.test(line)) throw new Error(`Heatmap line ${n}: expected "heatmap".`); started = true; return; }
    let m;
    if ((m = /^title\s+(.+)$/i.exec(line))) model.title = unquote(m[1]);
    else if ((m = /^columns\s*\[(.*)\]$/i.exec(line))) {
      const cols = splitList(m[1], n);
      if (cols.some(c => !c.trim())) throw new Error(`Heatmap line ${n}: empty column name.`);
      model.columns = cols;
    } else if ((m = /^row\s+("[^"]*"|\S+)\s*\[(.*)\]$/i.exec(line))) {
      model.rows.push({
        label: unquote(m[1]),
        values: splitList(m[2], n).map(v => {
          if (!v || v === "-") return null;
          const x = Number(v);
          if (!Number.isFinite(x)) throw new Error(`Heatmap line ${n}: "${v}" is not a number.`);
          return x;
        }),
      });
    } else if ((m = scaleRe.exec(line))) {
      const lo = +m[1];
      const hi = +m[2];
      if (!(lo < hi)) throw new Error(`Heatmap line ${n}: scale min must be less than max.`);
      model.scale = [lo, hi];
    } else if ((m = /^colors\s+(sequential|diverging|risk)$/i.exec(line))) model.colors = m[1].toLowerCase();
    else if ((m = centerRe.exec(line))) model.center = +m[1];
    else if ((m = /^values\s+(on|off)$/i.exec(line))) model.values = m[1].toLowerCase() === "on";
    else if ((m = /^unit\s+(.+)$/i.exec(line))) model.unit = unquote(m[1]);
    else throw new Error(`Heatmap line ${n}: cannot read "${line}".`);
  });
  if (!model.columns?.length || !model.rows.length) throw new Error("Heatmap: requires columns and at least one row.");
  for (const row of model.rows) if (row.values.length !== model.columns.length) throw new Error(`Heatmap: row "${row.label}" length mismatch.`);
  return model;
}
function drawHeatmap(model, svg, p, width = 600) {
  const doc = svg.ownerDocument || globalThis.document;
  const cols = model.columns.length;
  const add = (parent, tag, attrs, text) => {
    const e = doc.createElementNS ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, String(v));
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
  };
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of model.rows) {
    for (const v of r.values) {
      if (v !== null) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
  }
  if (model.scale) [lo, hi] = model.scale;
  else if (lo > hi) [lo, hi] = [0, 1];
  if (!model.scale && lo > 0 && model.colors !== "diverging") lo = 0;
  if (hi === lo) hi = lo + 1;
  const center = model.colors === "diverging"
    ? (model.center ?? (lo < 0 && hi > 0 ? 0 : (lo + hi) / 2))
    : null;
  const stops = p[model.colors] || p.sequential;
  const pos = v => (
    center === null
      ? (v - lo) / (hi - lo)
      : (v < center
        ? 0.5 - 0.5 * (center - v) / Math.max(center - lo, 1e-9)
        : 0.5 + 0.5 * (v - center) / Math.max(hi - center, 1e-9))
  );
  const maxLabel = Math.max(...model.rows.map(r => r.label.length * 8));
  const rowW = Math.min(width * 0.36, Math.max(64, maxLabel + 16));
  const cellW = Math.max(26, Math.min(88, (width - rowW - 8) / cols));
  const cellH = Math.round(Math.max(26, Math.min(38, cellW * 0.6)));
  const top = (model.title ? 28 : 0) + 24;
  const totalW = Math.ceil(Math.max(rowW + cellW * cols + 4, 220));
  const totalH = Math.ceil(top + cellH * model.rows.length + 34);
  svg.setAttribute("viewBox", `0 0 ${totalW} ${totalH}`);
  svg.setAttribute("width", String(totalW));
  svg.setAttribute("height", String(totalH));
  const g = add(svg, "g", { class: "orbit-heatmap" });
  const showValues = model.values ?? (cellW >= 30 && cols <= 16);
  if (model.title) {
    add(g, "text", {
      x: totalW / 2,
      y: 18,
      "text-anchor": "middle",
      fill: p.ink,
      "font-size": 15,
      "font-weight": 600,
      "font-family": p.font,
    }, model.title);
  }
  model.columns.forEach((c, i) => {
    add(g, "text", {
      x: rowW + cellW * (i + 0.5),
      y: top - 7,
      "text-anchor": "middle",
      fill: p.ink2,
      "font-size": 12,
      "font-family": p.font,
    }, c);
  });
  model.rows.forEach((row, r) => {
    const y = top + cellH * r;
    add(g, "text", {
      x: rowW - 8,
      y: y + cellH / 2,
      "text-anchor": "end",
      "dominant-baseline": "central",
      fill: p.ink,
      "font-size": 13,
      "font-family": p.font,
    }, row.label);
    row.values.forEach((v, c) => {
      const x = rowW + cellW * c;
      const fill = v === null ? mixHex(p.bg, p.ink, 0.04) : ramp(stops, pos(v));
      const label = v === null ? "-" : `${Math.round(v * 100) / 100}${model.unit}`;
      const rect = add(g, "rect", {
        x: x + 1,
        y: y + 1,
        width: cellW - 2,
        height: cellH - 2,
        rx: 3,
        fill,
        class: "orbit-heatmap-cell",
      });
      add(rect, "title", {}, `${row.label} · ${model.columns[c]}: ${label}`);
      if (showValues) {
        add(g, "text", {
          x: x + cellW / 2,
          y: y + cellH / 2,
          "text-anchor": "middle",
          "dominant-baseline": "central",
          fill: v === null ? p.ink3 : inkOn(fill, "#111111", "#ffffff"),
          "font-size": 12,
          "font-family": p.font,
        }, label);
      }
    });
  });
  const ly = top + cellH * model.rows.length + 14;
  stops.forEach((c, i) => {
    add(g, "rect", { x: rowW + i * 18, y: ly, width: 16, height: 10, rx: 2, fill: c });
  });
  add(g, "text", {
    x: rowW + stops.length * 18 + 6,
    y: ly + 9,
    fill: p.ink2,
    "font-size": 11,
    "font-family": p.font,
  }, `${lo}${model.unit} – ${hi}${model.unit}`);
  return svg;
}
module.exports = {
  SVG_NS,
  parseColor,
  mixHex,
  ramp,
  inkOn,
  readTheme,
  buildPalette,
  themeCss,
  mermaidConfig,
  obsidianConfig,
  splitList,
  parseHeatmap,
  drawHeatmap,
};
