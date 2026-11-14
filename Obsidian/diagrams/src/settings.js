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

const LIMITS = { grow: [100, 160], maxHeight: [40, 100], minFont: [8, 14] };
const CHOICES = { language: ['auto', 'en', 'zh'] };

// Keeps known keys only, with values of the right type and in range.
function sanitizeSettings(saved) {
  const settings = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    const value = saved?.[key];
    if (typeof DEFAULTS[key] === 'boolean' && typeof value === 'boolean') settings[key] = value;
    else if (LIMITS[key] && Number.isFinite(value)) settings[key] = Math.round(Math.min(Math.max(value, LIMITS[key][0]), LIMITS[key][1]));
    else if (CHOICES[key] && CHOICES[key].includes(value)) settings[key] = value;
  }
  return settings;
}

module.exports = { DEFAULTS, LIMITS, CHOICES, sanitizeSettings };
