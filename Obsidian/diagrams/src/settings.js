'use strict';

const DEFAULTS = Object.freeze({
  theme: true,
  fit: true,
  wide: true,
  reflow: true,
  grow: 115,
  maxHeight: 85,
  minFont: 11,
  fullView: true,
  language: 'zh',
});

const LIMITS = {
  grow: [100, 160],
  maxHeight: [40, 100],
  minFont: [8, 14],
};

function sanitizeSettings(saved) {
  const out = { ...DEFAULTS };
  for (const key in DEFAULTS) {
    const val = saved?.[key];
    if (typeof DEFAULTS[key] === 'boolean' && typeof val === 'boolean') {
      out[key] = val;
    } else if (LIMITS[key] && Number.isFinite(val)) {
      out[key] = Math.round(Math.min(Math.max(val, LIMITS[key][0]), LIMITS[key][1]));
    } else if (key === 'language' && (val === 'auto' || val === 'en' || val === 'zh')) {
      out[key] = val;
    }
  }
  return out;
}

module.exports = { DEFAULTS, LIMITS, sanitizeSettings };
