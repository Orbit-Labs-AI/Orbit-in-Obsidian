'use strict';

function mermaidConfig(p) {
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    darkMode: p.dark,
    fontFamily: p.font,
    fontSize: 14,
    htmlLabels: true,
    themeVariables: {
      darkMode: p.dark,
      background: p.bg,
      fontFamily: p.font,
      fontSize: '14px',
      primaryColor: p.node,
      primaryTextColor: p.ink,
      primaryBorderColor: p.nodeBorder,
      secondaryColor: p.accentFill,
      secondaryTextColor: p.ink,
      secondaryBorderColor: p.accentBorder,
      tertiaryColor: p.cluster,
      tertiaryTextColor: p.ink,
      tertiaryBorderColor: p.clusterBorder,
      lineColor: p.line,
      textColor: p.ink,
      titleColor: p.ink,
      edgeLabelBackground: p.bg,
    },
    themeCSS: `.label,.nodeLabel,.edgeLabel{font-family:${p.font}}.cluster rect{rx:10px;ry:10px}.edgeLabel rect,.labelBkg{fill:${p.bg};background:${p.bg}}`,
    flowchart: { useMaxWidth: false },
    sequence: { useMaxWidth: false, mirrorActors: false },
    c4: { useMaxWidth: false, personFontFamily: p.font },
  };
}

function obsidianConfig() {
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    themeVariables: { fontFamily: 'var(--font-mermaid)' },
  };
}

module.exports = { mermaidConfig, obsidianConfig };
