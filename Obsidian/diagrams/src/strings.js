'use strict';

const STRINGS = {
  en: {
    fullView: 'Full size', fit: 'Fit', actual: 'Actual', zoomIn: 'Zoom in', zoomOut: 'Zoom out',
    redraw: 'Redraw diagrams', look: 'Look', size: 'Size', other: 'Other',
    theme: 'Orbit theme', themeDesc: 'Theme colours and frame.',
    fitName: 'Fit space', fitDesc: 'Scale diagrams to fit.',
    wide: 'Full pane', wideDesc: 'Extend wide charts.',
    reflow: 'Auto turn', reflowDesc: 'Turn narrow LR flowcharts.',
    grow: 'Max scale', growDesc: (n) => `${n}%`,
    maxHeight: 'Max height', maxHeightDesc: (n) => `${n}%`,
    minFont: 'Min font', minFontDesc: (n) => `${n}px`,
    fullViewName: 'Full-size', fullViewDesc: 'Zoom and pan modal.',
    language: 'Language', languageDesc: 'UI language.', languageAuto: 'Auto',
    languageSuite: (n) => `Orbit Identity: ${n}`,
    team: 'Team', teamTip: 'Orbit Sync',
    teamIntro: (m) => `Managed by ${m}`, teamMaintainer: 'Synced by maintainers.',
    reset: 'Reset', resetDesc: 'Restore defaults.', resetButton: 'Reset',
    mapUpper: 'Upper', mapMiddle: 'Middle', mapAgent: 'Lower (Agent)',
  },
  zh: {
    fullView: '全尺寸', fit: '适应', actual: '原尺寸', zoomIn: '放大', zoomOut: '缩小',
    redraw: '重绘图表', look: '外观', size: '尺寸', other: '其他',
    theme: 'Orbit 主题', themeDesc: '跟随主题与边框。',
    fitName: '适应空间', fitDesc: '按空间缩放图表。',
    wide: '占满窗格', wideDesc: '宽图伸入留白。',
    reflow: '自动转向', reflowDesc: '窄处横向转纵向。',
    grow: '最大放大', growDesc: (n) => `${n}%`,
    maxHeight: '最大高度', maxHeightDesc: (n) => `${n}%`,
    minFont: '最小字号', minFontDesc: (n) => `${n}px`,
    fullViewName: '全尺寸按钮', fullViewDesc: '缩放拖动查看。',
    language: '语言', languageDesc: '界面语言。', languageAuto: '跟随 Obsidian',
    languageSuite: (n) => `跟随 Orbit Identity：${n}`,
    team: '团队', teamTip: '团队共享',
    teamIntro: (m) => `由 ${m} 管理`, teamMaintainer: '维护者修改自动同步。',
    reset: '恢复默认', resetDesc: '恢复默认项。', resetButton: '恢复',
    mapUpper: '上层', mapMiddle: '中层', mapAgent: '下层（智能体）',
  },
};

module.exports = { STRINGS };
