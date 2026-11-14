'use strict';

const { FONT_SIZE } = require('./constants');
const { mix, inkOn } = require('./color');
const { STATUS } = require('./palette');

function themeVariables(p) {
  const v = {
    darkMode: p.dark, background: p.bg, fontFamily: p.font, fontSize: `${FONT_SIZE}px`,
    primaryColor: p.node, primaryTextColor: p.ink, primaryBorderColor: p.nodeBorder,
    secondaryColor: p.tones.accent.fill, secondaryTextColor: p.ink, secondaryBorderColor: p.tones.accent.border,
    tertiaryColor: p.cluster, tertiaryTextColor: p.ink, tertiaryBorderColor: p.clusterBorder,
    mainBkg: p.node, nodeBkg: p.node, nodeBorder: p.nodeBorder, nodeTextColor: p.ink, textColor: p.ink, titleColor: p.ink,
    lineColor: p.line, defaultLinkColor: p.line, arrowheadColor: p.line, border2: p.clusterBorder,
    clusterBkg: p.cluster, clusterBorder: p.clusterBorder, edgeLabelBackground: p.bg, labelBackgroundColor: p.bg,
    // Sequence
    actorBkg: p.node, actorBorder: p.nodeBorder, actorTextColor: p.ink, actorLineColor: p.axis,
    signalColor: p.ink2, signalTextColor: p.ink, labelBoxBkgColor: p.cluster, labelBoxBorderColor: p.clusterBorder,
    labelTextColor: p.ink2, loopTextColor: p.ink2, sequenceNumberColor: p.bg,
    noteBkgColor: p.tones.warn.fill, noteTextColor: p.ink, noteBorderColor: p.tones.warn.border,
    activationBkgColor: p.tones.accent.fill, activationBorderColor: p.tones.accent.border,
    // Gantt
    sectionBkgColor: mix(p.bg, p.ink, 0.03), altSectionBkgColor: p.bg, sectionBkgColor2: mix(p.bg, p.ink, 0.03),
    excludeBkgColor: mix(p.bg, p.ink, p.dark ? 0.05 : 0.04), gridColor: p.grid, todayLineColor: p.tones.crit.solid,
    taskBkgColor: p.tones.accent.fill, taskBorderColor: p.tones.accent.border, taskTextColor: p.ink,
    taskTextLightColor: p.ink, taskTextDarkColor: p.ink, taskTextOutsideColor: p.ink, taskTextClickableColor: p.accent,
    activeTaskBkgColor: mix(p.bg, p.accent, p.dark ? 0.42 : 0.3), activeTaskBorderColor: p.accent,
    doneTaskBkgColor: mix(p.bg, p.ink, p.dark ? 0.14 : 0.08), doneTaskBorderColor: mix(p.bg, p.ink, 0.28),
    critBkgColor: p.tones.crit.fill, critBorderColor: p.tones.crit.border, vertLineColor: p.ink2,
    // State, class, entity relationship, requirement
    stateBkg: p.node, stateLabelColor: p.ink, labelColor: p.ink, altBackground: p.cluster,
    compositeBackground: p.cluster, compositeBorder: p.clusterBorder, compositeTitleBackground: p.cluster,
    transitionColor: p.line, transitionLabelColor: p.ink2, specialStateColor: p.ink2, innerEndBackground: p.ink2,
    errorBkgColor: p.tones.crit.fill, errorTextColor: p.tones.crit.ink, classText: p.ink,
    attributeBackgroundColorOdd: p.bg, attributeBackgroundColorEven: mix(p.bg, p.ink, 0.03), rowOdd: p.bg, rowEven: mix(p.bg, p.ink, 0.03),
    requirementBackground: p.node, requirementBorderColor: p.nodeBorder, requirementBorderSize: '1', requirementTextColor: p.ink,
    relationColor: p.line, relationLabelBackground: p.bg, relationLabelColor: p.ink2,
    personBkg: p.node, personBorder: p.nodeBorder,
    // Pie
    pieTitleTextSize: '15px', pieTitleTextColor: p.ink, pieSectionTextSize: '13px', pieSectionTextColor: '#ffffff',
    pieLegendTextSize: '13px', pieLegendTextColor: p.ink, pieStrokeColor: p.bg, pieStrokeWidth: '2px',
    pieOuterStrokeWidth: '0px', pieOuterStrokeColor: p.bg, pieOpacity: '1',
    // Quadrant
    quadrant1Fill: mix(p.bg, p.series[0], p.dark ? 0.2 : 0.1), quadrant2Fill: mix(p.bg, p.series[2], p.dark ? 0.2 : 0.1),
    quadrant3Fill: mix(p.bg, p.ink, p.dark ? 0.06 : 0.035), quadrant4Fill: mix(p.bg, p.series[3], p.dark ? 0.2 : 0.11),
    quadrant1TextFill: p.ink2, quadrant2TextFill: p.ink2, quadrant3TextFill: p.ink2, quadrant4TextFill: p.ink2,
    quadrantPointFill: p.accent, quadrantPointTextFill: p.ink, quadrantXAxisTextFill: p.ink2, quadrantYAxisTextFill: p.ink2,
    quadrantInternalBorderStrokeFill: p.bg, quadrantExternalBorderStrokeFill: p.clusterBorder, quadrantTitleFill: p.ink,
    // Git
    commitLabelColor: p.ink, commitLabelBackground: mix(p.bg, p.ink, 0.06), commitLabelFontSize: '11px',
    tagLabelColor: p.tones.accent.ink, tagLabelBackground: p.tones.accent.fill, tagLabelBorder: p.tones.accent.border, tagLabelFontSize: '11px',
    // Architecture
    archEdgeColor: p.line, archEdgeArrowColor: p.line, archEdgeWidth: '1.5', archGroupBorderColor: p.clusterBorder, archGroupBorderWidth: '1px',
    // Venn
    vennTitleTextColor: p.ink, vennSetTextColor: p.ink,
    // Journey (its colour arrays in the config would be appended to Mermaid's, so they are set here)
    faceColor: mix(p.bg, STATUS.warn, p.dark ? 0.3 : 0.22),
    scaleLabelColor: p.ink2,
    xyChart: {
      backgroundColor: p.bg, titleColor: p.ink,
      xAxisLabelColor: p.ink2, xAxisTitleColor: p.ink2, xAxisTickColor: p.axis, xAxisLineColor: p.axis,
      yAxisLabelColor: p.ink2, yAxisTitleColor: p.ink2, yAxisTickColor: p.axis, yAxisLineColor: p.axis,
      plotColorPalette: p.series.join(','),
    },
    packet: {
      startByteColor: p.ink3, endByteColor: p.ink3, labelColor: p.ink, titleColor: p.ink, blockStrokeColor: p.nodeBorder,
      blockStrokeWidth: '1', blockFillColor: p.node, byteFontSize: '10px', labelFontSize: '12px', titleFontSize: '14px',
    },
    treemap: {
      sectionStrokeColor: p.clusterBorder, sectionStrokeWidth: '1', sectionFillColor: p.cluster, leafStrokeColor: p.bg,
      leafStrokeWidth: '2', leafFillColor: p.node, labelColor: p.ink, labelFontSize: '13px', valueColor: p.ink2,
      valueFontSize: '12px', titleColor: p.ink, titleFontSize: '15px',
    },
    radar: {
      axisColor: p.axis, axisStrokeWidth: 1, axisLabelFontSize: 12, curveOpacity: 0.22, curveStrokeWidth: 2,
      graticuleColor: p.grid, graticuleOpacity: 0, graticuleStrokeWidth: 1, legendBoxSize: 12, legendFontSize: 12,
    },
  };
  for (let i = 0; i < 12; i++) {
    const k = i % p.series.length;
    v[`cScale${i}`] = p.sections[k];
    v[`cScaleLabel${i}`] = p.ink;
    v[`cScalePeer${i}`] = p.sectionBorders[k];
    v[`cScaleInv${i}`] = p.series[k];
    v[`pie${i + 1}`] = p.series[k];
  }
  for (let i = 0; i < 6; i++) v[`actor${i}`] = p.series[i];
  for (let i = 0; i < 8; i++) {
    v[`git${i}`] = p.series[i];
    v[`gitBranchLabel${i}`] = inkOn(p.series[i], '#111111', '#ffffff');
    v[`gitInv${i}`] = p.bg;
    v[`fillType${i}`] = p.sections[i];
    v[`venn${i + 1}`] = p.series[i];
  }
  for (let i = 0; i < 5; i++) {
    v[`surface${i}`] = mix(p.bg, p.ink, 0.03 + 0.03 * i);
    v[`surfacePeer${i}`] = mix(p.bg, p.ink, 0.15 + 0.04 * i);
  }
  return v;
}

// Extra rules, scoped by Mermaid to each diagram's id. They are in place while Mermaid measures
// labels, so sizes stay exact.
function themeCss(p) {
  const tones = Object.entries(p.tones).map(([name, t]) => `
    .node.${name} > rect, .node.${name} > polygon, .node.${name} > circle, .node.${name} > ellipse, .node.${name} > path,
    .node.${name} .label-container, .node.${name} .basic { fill: ${t.fill}; stroke: ${t.border}; }
    .node.${name} .label-container > path[fill]:not([fill="none"]) { fill: ${t.fill}; }
    .node.${name} .label-container > path[stroke]:not([stroke="none"]) { stroke: ${t.border}; }
    .node.${name} .nodeLabel, .node.${name} .nodeLabel p, .node.${name} text { color: ${t.ink}; fill: ${t.ink}; }`).join('');
  return `
    .label, .nodeLabel, .edgeLabel, .cluster-label { font-family: ${p.font}; }
    .node rect, .node polygon, .node circle, .node ellipse, .node path, .node .label-container { stroke-width: 1px; }
    .cluster rect { rx: 10px; ry: 10px; stroke-width: 1px; }
    .node > rect.basic:not([rx]) { rx: 4px; ry: 4px; }
    .node > rect.basic[rx="5"] { rx: 10px; ry: 10px; }
    .cluster-label .nodeLabel, .cluster-label .nodeLabel p, .cluster-label span { color: ${p.ink2}; font-size: 12.5px; font-weight: 600; }
    .cluster text { fill: ${p.ink2}; font-weight: 600; }
    .edgeLabel, .edgeLabel p, .edgeLabel span { color: ${p.ink2}; background-color: ${p.bg}; font-size: 12.5px; }
    .edgeLabel rect, .labelBkg { fill: ${p.bg}; background-color: ${p.bg}; opacity: 1; }
    .flowchart-link, .edgePath .path, .relation, .transition, .messageLine0, .messageLine1 { stroke-linecap: round; }
    .flowchart-link { stroke-width: 1.3px; }
    marker path { stroke-width: 0; }
    .flowchartTitleText, .titleText, .pieTitleText, text.title, text[font-size="4ex"] { fill: ${p.ink}; font-weight: 600; font-size: 15px; }
    ${tones}
    .node.muted > rect, .node.muted > polygon, .node.muted > circle, .node.muted > ellipse, .node.muted > path,
    .node.muted .label-container, .node.muted .basic { fill: ${p.muted.fill}; stroke: ${p.muted.border}; stroke-dasharray: 4 3; }
    .node.muted .label-container > path[fill]:not([fill="none"]) { fill: ${p.muted.fill}; }
    .node.muted .label-container > path[stroke]:not([stroke="none"]) { stroke: ${p.muted.border}; stroke-dasharray: 4 3; }
    .node.muted .nodeLabel, .node.muted .nodeLabel p, .node.muted text { color: ${p.muted.ink}; fill: ${p.muted.ink}; }
    rect.actor, .actor-box { stroke-width: 1px; }
    text.actor > tspan { font-weight: 500; }
    .actor-line { stroke-dasharray: 2 3; }
    .loopLine { stroke: ${p.clusterBorder}; stroke-dasharray: 3 3; }
    .labelBox { rx: 3px; }
    .note { rx: 6px; ry: 6px; }
    .sequenceNumber { font-size: 11px; font-weight: 600; }
    .task { rx: 4px; ry: 4px; }
    .grid .tick line { stroke-opacity: 1; }
    .grid path { stroke-width: 0; }
    .sectionTitle { fill: ${p.ink2}; font-weight: 600; }
    .pieCircle { stroke-linejoin: round; }
    .legend text { fill: ${p.ink}; }
    .commit-label-bkg { rx: 4px; ry: 4px; }
    .mindmap-node .node-bkg, .section-root rect, .section-root path { stroke-width: 0; }
    .mindmap-node:not(.section-root) .nodeLabel, .mindmap-node:not(.section-root) span, .mindmap-node:not(.section-root) p { color: ${p.ink}; }
    .section-root .nodeLabel, .section-root span, .section-root p { color: ${inkOn(p.series[0], '#111111', '#ffffff')}; }
    ${p.series.map((c, i) => `.section-edge-${i - 1} { stroke: ${p.sectionBorders[i]}; }`).join(' ')}
    ${p.series.map((c, i) => `.radarCurve-${i}, .radarLegendBox-${i} { fill: ${c}; stroke: ${c}; }`).join(' ')}
    .radarGraticule { fill: ${p.ink}; fill-opacity: 0.018; stroke: ${p.grid}; }
    .radarAxisLabel { fill: ${p.ink2}; }
    .radarTitle { fill: ${p.ink}; font-weight: 600; font-size: 15px; }
    svg [style*="fill: #087ebf"] { fill: ${p.tones.accent.fill} !important; }
    svg [style*="stroke: #fff"] { stroke: ${p.tones.accent.ink} !important; }
    svg [style*="fill: #fff"] { fill: ${p.tones.accent.ink} !important; }
    .venn-title { font-size: 15px !important; font-weight: 600; fill: ${p.ink} !important; }
    .grid .tick line { stroke: ${p.grid}; }
    .grid .tick text { fill: ${p.ink2}; }
    .today { stroke: ${p.tones.crit.solid}; stroke-width: 1.5px; stroke-dasharray: 4 3; opacity: 0.75; }
    [stroke="#444444"] { stroke: ${p.line}; }
    text[fill="#444444"] { fill: ${p.ink2}; }
    #arrowhead path, #arrowend path { fill: ${p.line}; stroke: ${p.line}; }
    .link { mix-blend-mode: normal !important; }
    .links { stroke-opacity: ${p.dark ? 0.6 : 0.5}; }
    marker[id*="_er-zero"] circle { fill: ${p.bg}; }
    .treemapLeaf { fill-opacity: 0.9; }
    .treemapSectionHeader { fill-opacity: 0; }
  `;
}

// C4 draws white text on solid fills: the theme's accent darkened for people and systems,
// a neutral grey for external ones.
function c4Config(p) {
  const conf = { useMaxWidth: false, diagramMarginX: 8, diagramMarginY: 8 };
  const night = '#0b1220';
  const fills = {
    person: mix(p.accent, night, 0.45), system: mix(p.accent, night, 0.3),
    container: mix(p.accent, night, 0.22), component: mix(p.accent, night, 0.14),
  };
  const outside = mix('#7b8494', night, 0.18);
  for (const [kind, fill] of Object.entries(fills)) {
    for (const variant of kind === 'person' ? [''] : ['', '_db', '_queue']) {
      conf[`${kind}${variant}_bg_color`] = fill;
      conf[`${kind}${variant}_border_color`] = mix(fill, night, 0.2);
      conf[`external_${kind}${variant}_bg_color`] = outside;
      conf[`external_${kind}${variant}_border_color`] = mix(outside, night, 0.2);
    }
  }
  for (const kind of ['person', 'system', 'system_db', 'system_queue', 'container', 'container_db', 'container_queue', 'component', 'component_db', 'component_queue', 'boundary', 'message']) {
    conf[`${kind}FontFamily`] = p.font;
    if (kind !== 'boundary' && kind !== 'message') conf[`external_${kind}FontFamily`] = p.font;
  }
  return conf;
}

function mermaidConfig(p) {
  const font = p.font;
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    darkMode: p.dark,
    fontFamily: font,
    fontSize: FONT_SIZE,
    htmlLabels: true,
    themeVariables: themeVariables(p),
    themeCSS: themeCss(p),
    flowchart: { useMaxWidth: false, curve: 'basis', padding: 12, nodeSpacing: 40, rankSpacing: 46, diagramPadding: 8, wrappingWidth: 190, titleTopMargin: 12 },
    sequence: {
      useMaxWidth: false, diagramMarginX: 8, diagramMarginY: 8, actorMargin: 44, width: 120, height: 42, boxMargin: 8,
      boxTextMargin: 4, noteMargin: 10, messageMargin: 32, mirrorActors: false, bottomMarginAdj: 1,
      actorFontSize: 14, actorFontFamily: font, noteFontSize: 13, noteFontFamily: font, messageFontSize: 13, messageFontFamily: font,
    },
    gantt: {
      useMaxWidth: false, titleTopMargin: 18, barHeight: 20, barGap: 6, topPadding: 44, leftPadding: 76, rightPadding: 12,
      gridLineStartPadding: 34, fontSize: 12, sectionFontSize: 12, numberSectionStyles: 4, weekday: 'monday',
    },
    journey: {
      useMaxWidth: false, diagramMarginX: 8, diagramMarginY: 8, leftMargin: 110, width: 130, height: 44, boxMargin: 8,
      taskFontSize: 13, taskFontFamily: font, titleFontFamily: font, titleFontSize: '15px', titleColor: p.ink,
    },
    timeline: { useMaxWidth: false, diagramMarginX: 8, diagramMarginY: 8, leftMargin: 110, width: 150, height: 50, taskFontSize: 13, taskFontFamily: font },
    class: { useMaxWidth: false, hideEmptyMembersBox: true },
    state: { useMaxWidth: false, padding: 8, titleTopMargin: 12 },
    er: { useMaxWidth: false, diagramPadding: 8, titleTopMargin: 12, minEntityWidth: 90, entityPadding: 12, fontSize: 13 },
    pie: { useMaxWidth: false, textPosition: 0.72 },
    quadrantChart: {
      useMaxWidth: false, chartWidth: 460, chartHeight: 460, titleFontSize: 15, titlePadding: 10, quadrantPadding: 4,
      quadrantLabelFontSize: 13, pointLabelFontSize: 12, xAxisLabelFontSize: 12, yAxisLabelFontSize: 12, pointRadius: 5,
      quadrantInternalBorderStrokeWidth: 2, quadrantExternalBorderStrokeWidth: 1,
    },
    xyChart: { useMaxWidth: false, width: 640, height: 320, titleFontSize: 15, titlePadding: 8, plotReservedSpacePercent: 50,
      xAxis: { labelFontSize: 12, titleFontSize: 13, tickLength: 4, tickWidth: 1, axisLineWidth: 1 },
      yAxis: { labelFontSize: 12, titleFontSize: 13, tickLength: 4, tickWidth: 1, axisLineWidth: 1 } },
    requirement: { useMaxWidth: false, fontSize: 13 },
    mindmap: { useMaxWidth: false, padding: 10, maxNodeWidth: 180 },
    kanban: { useMaxWidth: false, padding: 8, sectionWidth: 180 },
    gitGraph: { useMaxWidth: false, diagramPadding: 8, mainBranchName: 'main', showCommitLabel: true, rotateCommitLabel: false },
    c4: c4Config(p),
    sankey: { useMaxWidth: false, width: 640, height: 320, linkColor: 'gradient', nodeAlignment: 'justify', showValues: true },
    block: { useMaxWidth: false, padding: 8 },
    packet: { useMaxWidth: false, rowHeight: 30, bitWidth: 20, bitsPerRow: 32, showBits: true, paddingX: 4, paddingY: 4 },
    architecture: { useMaxWidth: false, padding: 30, iconSize: 56, fontSize: 13 },
    radar: { useMaxWidth: false, width: 380, height: 380, marginTop: 36, marginBottom: 36, marginLeft: 60, marginRight: 60, curveTension: 0.17 },
    venn: { useMaxWidth: false, width: 520, height: 320, padding: 12 },
    treemap: { useMaxWidth: false, padding: 6, diagramPadding: 8, showValues: true, borderWidth: 1, valueFontSize: 12, labelFontSize: 13 },
    ishikawa: { useMaxWidth: false, diagramPadding: 8 },
  };
}

// Obsidian's own call (app.js, 1.14), restored when the plugin unloads or the theme is off.
function obsidianConfig() {
  return {
    startOnLoad: false, securityLevel: 'strict', themeVariables: { fontFamily: 'var(--font-mermaid)' },
    flowchart: { useMaxWidth: false }, sequence: { useMaxWidth: false },
    gantt: { useMaxWidth: true, axisFormatter: [['%Y-%m-%d', (d) => d.getDay() === 1]] },
    journey: { useMaxWidth: true }, class: { useMaxWidth: true }, git: { useMaxWidth: false },
    state: { useMaxWidth: true }, er: { useMaxWidth: false }, pie: { useMaxWidth: true },
  };
}

module.exports = { themeVariables, themeCss, mermaidConfig, c4Config, obsidianConfig };
