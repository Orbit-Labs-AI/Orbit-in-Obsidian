/** Orbit's own look for Obsidian. Made by scripts/look/build.ts from the map and the tokens there: change those and run it, never this file. */
export const version = "0.1.0";
export const minAppVersion = "1.15.0";

export const samples = {
  light: { "--background-primary": "#f5f4f0", "--background-secondary": "#e6e4dd", "--background-modifier-border": "rgba(23, 24, 27, 0.085)", "--menu-background": "#ffffff", "--text-muted": "#45484f", "--text-normal": "#17181b", "--interactive-accent": "hsl(225, 8.0%, 9.8%)", "--text-on-accent": "color(from var(--interactive-accent) srgb-linear calc(clamp(0, (0.179129 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.23) * 1000000000, 1) * 0.008568) calc(clamp(0, (0.179129 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.23) * 1000000000, 1) * 0.009134) calc(clamp(0, (0.179129 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.23) * 1000000000, 1) * 0.011))" },
  dark: { "--background-primary": "#161619", "--background-secondary": "#242428", "--background-modifier-border": "rgba(255, 255, 255, 0.1)", "--menu-background": "#2f2f34", "--text-muted": "#c9c9ce", "--text-normal": "#f2f2f4", "--interactive-accent": "hsl(240, 8.3%, 95.3%)", "--text-on-accent": "color(from var(--interactive-accent) srgb-linear calc(clamp(0, (0.179129 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.23) * 1000000000, 1) * 0.008568) calc(clamp(0, (0.179129 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.23) * 1000000000, 1) * 0.009134) calc(clamp(0, (0.179129 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.23) * 1000000000, 1) * 0.011))" },
} as const;

export const sheet = `/* Made from the tokens of Orbit Brand. Every value on the body stands where Obsidian 1.16.2 sets it itself; a snippet of yours wins against it. */

body {
  --color-accent-1: var(--color-accent);
  --color-accent-2: color-mix(in srgb, var(--color-accent) 84%, color(from var(--color-accent) srgb-linear clamp(0, clamp(0, (0.06 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.179129) * 1000000000, 1) - clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.65) * 1000000000, 1), 1) clamp(0, clamp(0, (0.06 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.179129) * 1000000000, 1) - clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.65) * 1000000000, 1), 1) clamp(0, clamp(0, (0.06 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.179129) * 1000000000, 1) - clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.65) * 1000000000, 1), 1)));
  --interactive-accent-hover: var(--color-accent-2);
  --text-on-accent: color(from var(--interactive-accent) srgb-linear calc(clamp(0, (0.179129 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.23) * 1000000000, 1) * 0.008568) calc(clamp(0, (0.179129 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.23) * 1000000000, 1) * 0.009134) calc(clamp(0, (0.179129 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.23) * 1000000000, 1) * 0.011));
  --text-on-accent-inverted: #17181b;
  --hr-thickness: 1px;
  --hr-color: var(--background-modifier-border-hover);
  --blockquote-border-thickness: 1px;
  --menu-border-color: var(--background-modifier-border);
  --modal-border-color: var(--background-modifier-border);
  --prompt-border-color: var(--background-modifier-border);
  --setting-items-border-width: 1px;
  --toggle-thumb-color: var(--text-on-accent);
  --modal-shadow: var(--shadow-l);
  --radius-s: 5px;
  --radius-m: 8px;
  --radius-l: 12px;
  --input-radius: 7px;
  --search-input-radius: 7px;
  --menu-radius: 10px;
  --modal-radius: 12px;
  --checkbox-radius: 50%;
  --tag-radius: var(--radius-s);
  --icon-s-stroke-width: 1.75px;
  --icon-m-stroke-width: 1.75px;
  --font-interface-theme: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro", system-ui, "Helvetica Neue", "PingFang SC", "Hiragino Sans GB", sans-serif;
  --font-text-theme: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro", system-ui, "Helvetica Neue", "PingFang SC", "Hiragino Sans GB", sans-serif;
  --font-monospace-theme: ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace, "PingFang SC", "Hiragino Sans GB";
  --line-height-normal: 1.6;
  --h1-size: 1.692em;
  --h2-size: 1.308em;
  --h3-size: 1.154em;
  --h4-size: 1em;
  --h5-size: 1em;
  --h6-size: 0.923em;
  --h1-weight: 600;
  --h2-weight: 600;
  --h3-weight: 600;
  --h4-weight: 600;
  --h5-weight: 500;
  --h6-weight: 500;
  --bold-modifier: 200;
  --nav-item-weight-active: 500;
  --anim-motion-smooth: cubic-bezier(0.2, 0.8, 0.2, 1);
  --code-keyword: var(--color-blue);
  --code-string: var(--color-green);
  --code-value: var(--color-orange);
  --code-tag: var(--color-pink);
  --code-important: var(--color-red);
  --graph-node-attachment: var(--color-yellow);
}
body:where(.theme-light) {
  --background-primary: #f5f4f0;
  --background-primary-alt: #e6e4dd;
  --background-secondary: #e6e4dd;
  --background-secondary-alt: #ffffff;
  --background-modifier-form-field: #f0efeb;
  --background-modifier-form-field-hover: #f0efeb;
  --background-modifier-cover: rgba(17, 19, 24, 0.22);
  --background-modifier-message: #17181b;
  --interactive-normal: #ffffff;
  --interactive-hover: #eceded;
  --menu-background: #ffffff;
  --suggestion-background: #ffffff;
  --prompt-background: #ffffff;
  --modal-background: #f5f4f0;
  --modal-sidebar-background: #e6e4dd;
  --settings-background: #f5f4f0;
  --setting-items-background: #ffffff;
  --bases-cards-background: #ffffff;
  --bases-kanban-card-background: #ffffff;
  --ribbon-background-collapsed: #e6e4dd;
  --workspace-background-translucent: rgba(236, 235, 229, 0.8);
  --drag-ghost-background: #17181b;
  --mono-0: #ffffff;
  --mono-100: #17181b;
  --mono-rgb-100: 23, 24, 27;
  --color-base-00: #f5f4f0;
  --color-base-05: #f0efeb;
  --color-base-10: #ebeae4;
  --color-base-20: #e6e4dd;
  --color-base-25: #dfddd6;
  --color-base-30: #d5d2cb;
  --color-base-35: #cbc8c0;
  --color-base-40: #c0bdb5;
  --color-base-50: #918e87;
  --color-base-60: #62666f;
  --color-base-70: #45484f;
  --color-base-100: #17181b;
  --text-normal: #17181b;
  --text-muted: #45484f;
  --text-faint: #62666f;
  --text-error: #c22a2b;
  --text-warning: #8a5a00;
  --text-success: #007630;
  --text-selection: #dfebf9;
  --accent-h: 225;
  --accent-s: 8.0%;
  --accent-l: 9.8%;
  --background-modifier-border: rgba(23, 24, 27, 0.085);
  --background-modifier-border-hover: rgba(23, 24, 27, 0.15);
  --background-modifier-border-focus: #45484f;
  --background-modifier-hover: rgba(23, 24, 27, 0.055);
  --background-modifier-active-hover: rgba(23, 24, 27, 0.1);
  --blockquote-border-color: #918e87;
  --blockquote-color: #45484f;
  --embed-border-start: 1px solid #918e87;
  --checkbox-border-color: #62666f;
  --checkbox-border-color-hover: #17181b;
  --toggle-background: #85827b;
  --slider-track-background: #85827b;
  --scrollbar-thumb-bg: rgba(23, 24, 27, 0.22);
  --scrollbar-active-thumb-bg: rgba(23, 24, 27, 0.45);
  --input-shadow: inset 0 0 0 1px rgba(23, 24, 27, 0.13), 0 1px 2px rgba(23, 24, 27, 0.04);
  --input-shadow-hover: inset 0 0 0 1px rgba(23, 24, 27, 0.22), 0 1px 2px rgba(23, 24, 27, 0.06);
  --shadow-xs: 0 1px 2px rgba(23, 24, 27, 0.08), 0 0 0 0.5px rgba(23, 24, 27, 0.07);
  --shadow-s: 0 1px 2px rgba(23, 24, 27, 0.06), 0 10px 28px rgba(23, 24, 27, 0.13);
  --shadow-l: 0 1px 2px rgba(23, 24, 27, 0.05), 0 22px 60px rgba(23, 24, 27, 0.24);
  --color-red: #c22a2b;
  --color-orange: #b53e00;
  --color-yellow: #925901;
  --color-green: #007630;
  --color-cyan: #017084;
  --color-blue: #1265c2;
  --color-purple: #5a3fd0;
  --color-pink: #a8416c;
  --background-modifier-error: #c62f2f;
  --background-modifier-error-hover: #b12c2d;
  --background-modifier-warning: #8a5a00;
  --background-modifier-success: #11843a;
  --callout-quote: #62666f;
  --highlight-background-red: rgba(198, 47, 47, 0.17);
  --highlight-background-orange: rgba(226, 96, 43, 0.24);
  --highlight-background-yellow: rgba(194, 120, 0, 0.28);
  --highlight-background-green: rgba(0, 159, 107, 0.2);
  --highlight-background-blue: rgba(42, 120, 214, 0.18);
  --highlight-background-purple: rgba(90, 63, 208, 0.15);
  --callout-warning: #8a5a00;
  --callout-example: #45484f;
  --color-red-rgb: 194, 42, 43;
  --color-orange-rgb: 181, 62, 0;
  --color-yellow-rgb: 146, 89, 1;
  --color-green-rgb: 0, 118, 48;
  --color-cyan-rgb: 1, 112, 132;
  --color-blue-rgb: 18, 101, 194;
  --color-purple-rgb: 90, 63, 208;
  --color-pink-rgb: 168, 65, 108;
  --background-modifier-error-rgb: 198, 47, 47;
  --background-modifier-success-rgb: 17, 132, 58;
  --orbit-good: #007630;
  --orbit-good-soft: #e4f3e8;
  --orbit-warn: #8a5a00;
  --orbit-warn-soft: #fbf0d8;
  --orbit-crit: #c22a2b;
  --orbit-crit-soft: #fbe8e6;
  --orbit-ai: #5a3fd0;
  --orbit-ai-soft: #efecff;
  --orbit-mark: #5f6b6f;
  --orbit-edge: rgba(23, 24, 27, 0.5);
  --sync-avatar-color-1: #2a78d6;
  --sync-avatar-color-2: #db5a24;
  --sync-avatar-color-3: #1f3e66;
  --sync-avatar-color-4: #683521;
  --sync-avatar-color-5: #c95f89;
  --sync-avatar-color-6: #22528b;
  --sync-avatar-color-7: #914325;
  --sync-avatar-color-8: #864661;
  --h6-color: #45484f;
  --code-function: #17181b;
  --code-property: #17181b;
  --code-operator: #45484f;
  --graph-line: #68665f;
  --graph-node-tag: #918e87;
  --canvas-color: #85827b;
  --canvas-dot-pattern: #c0bdb5;
}
body:where(.theme-dark) {
  --background-primary: #161619;
  --background-primary-alt: #242428;
  --background-secondary: #242428;
  --background-secondary-alt: #2f2f34;
  --background-modifier-form-field: #1e1e22;
  --background-modifier-form-field-hover: #1e1e22;
  --background-modifier-cover: rgba(0, 0, 0, 0.42);
  --background-modifier-message: #36363c;
  --interactive-normal: #2f2f34;
  --interactive-hover: #3f3f43;
  --menu-background: #2f2f34;
  --suggestion-background: #2f2f34;
  --prompt-background: #2f2f34;
  --modal-background: #242428;
  --modal-sidebar-background: #242428;
  --settings-background: #161619;
  --setting-items-background: #2f2f34;
  --bases-cards-background: #2f2f34;
  --bases-kanban-card-background: #2f2f34;
  --ribbon-background-collapsed: #242428;
  --workspace-background-translucent: rgba(38, 38, 43, 0.9);
  --drag-ghost-background: #36363c;
  --mono-0: #000000;
  --mono-100: #ffffff;
  --mono-rgb-100: 255, 255, 255;
  --color-base-00: #161619;
  --color-base-05: #1a1a1e;
  --color-base-10: #1e1e22;
  --color-base-20: #242428;
  --color-base-25: #2a2a2e;
  --color-base-30: #2f2f34;
  --color-base-35: #3a3a3f;
  --color-base-40: #4a4a50;
  --color-base-50: #727278;
  --color-base-60: #9a9aa0;
  --color-base-70: #c9c9ce;
  --color-base-100: #f2f2f4;
  --text-normal: #f2f2f4;
  --text-muted: #c9c9ce;
  --text-faint: #9a9aa0;
  --text-error: #ff7b72;
  --text-warning: #f0b341;
  --text-success: #4cc97a;
  --text-selection: #1c2a3e;
  --accent-h: 240;
  --accent-s: 8.3%;
  --accent-l: 95.3%;
  --background-modifier-border: rgba(255, 255, 255, 0.1);
  --background-modifier-border-hover: rgba(255, 255, 255, 0.17);
  --background-modifier-border-focus: #c9c9ce;
  --background-modifier-hover: rgba(255, 255, 255, 0.07);
  --background-modifier-active-hover: rgba(255, 255, 255, 0.13);
  --blockquote-border-color: #727278;
  --blockquote-color: #c9c9ce;
  --embed-border-start: 1px solid #727278;
  --checkbox-border-color: #9a9aa0;
  --checkbox-border-color-hover: #f2f2f4;
  --toggle-background: #78787e;
  --slider-track-background: #78787e;
  --scrollbar-thumb-bg: rgba(255, 255, 255, 0.22);
  --scrollbar-active-thumb-bg: rgba(255, 255, 255, 0.45);
  --input-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  --input-shadow-hover: inset 0 0 0 1px rgba(255, 255, 255, 0.22);
  --shadow-xs: 0 1px 2px rgba(0, 0, 0, 0.5), 0 0 0 0.5px rgba(255, 255, 255, 0.1);
  --shadow-s: 0 12px 40px rgba(0, 0, 0, 0.6), 0 0 0 0.5px rgba(255, 255, 255, 0.14);
  --shadow-l: 0 24px 70px rgba(0, 0, 0, 0.65), 0 0 0 0.5px rgba(255, 255, 255, 0.14);
  --color-red: #ff7b72;
  --color-orange: #f2703e;
  --color-yellow: #cd880c;
  --color-green: #4cc97a;
  --color-cyan: #37a3b9;
  --color-blue: #4a98f7;
  --color-purple: #b4a8ff;
  --color-pink: #ef6897;
  --background-modifier-error: #ff7b72;
  --background-modifier-error-hover: #fd8982;
  --background-modifier-warning: #f0b341;
  --background-modifier-success: #4cc97a;
  --callout-quote: #9a9aa0;
  --highlight-background-red: rgba(255, 123, 114, 0.3);
  --highlight-background-orange: rgba(217, 89, 38, 0.38);
  --highlight-background-yellow: rgba(201, 133, 0, 0.38);
  --highlight-background-green: rgba(25, 158, 112, 0.36);
  --highlight-background-blue: rgba(57, 135, 229, 0.36);
  --highlight-background-purple: rgba(180, 168, 255, 0.28);
  --callout-warning: #f0b341;
  --callout-example: #c9c9ce;
  --color-red-rgb: 255, 123, 114;
  --color-orange-rgb: 242, 112, 62;
  --color-yellow-rgb: 205, 136, 12;
  --color-green-rgb: 76, 201, 122;
  --color-cyan-rgb: 55, 163, 185;
  --color-blue-rgb: 74, 152, 247;
  --color-purple-rgb: 180, 168, 255;
  --color-pink-rgb: 239, 104, 151;
  --background-modifier-error-rgb: 255, 123, 114;
  --background-modifier-success-rgb: 76, 201, 122;
  --orbit-good: #4cc97a;
  --orbit-good-soft: #183522;
  --orbit-warn: #f0b341;
  --orbit-warn-soft: #3b2d12;
  --orbit-crit: #ff7b72;
  --orbit-crit-soft: #401f1e;
  --orbit-ai: #b4a8ff;
  --orbit-ai-soft: #2f2954;
  --orbit-mark: #a3adb0;
  --orbit-edge: rgba(255, 255, 255, 0.37);
  --sync-avatar-color-1: #3987e5;
  --sync-avatar-color-2: #d95926;
  --sync-avatar-color-3: #a8c7ee;
  --sync-avatar-color-4: #e8b5a2;
  --sync-avatar-color-5: #d55181;
  --sync-avatar-color-6: #83b2eb;
  --sync-avatar-color-7: #e39678;
  --sync-avatar-color-8: #e191af;
  --h6-color: #c9c9ce;
  --code-function: #f2f2f4;
  --code-property: #f2f2f4;
  --code-operator: #c9c9ce;
  --graph-line: #96969c;
  --graph-node-tag: #727278;
  --canvas-color: #78787e;
  --canvas-dot-pattern: #333338;
}

.theme-light {
  --background-secondary-alt: #ffffff;
  --background-modifier-cover: rgba(17, 19, 24, 0.22);
  --mono-0: #ffffff;
  --mono-100: #17181b;
  --mono-rgb-100: 23, 24, 27;
  --color-base-00: #f5f4f0;
  --color-base-05: #f0efeb;
  --color-base-10: #ebeae4;
  --color-base-20: #e6e4dd;
  --color-base-25: #dfddd6;
  --color-base-30: #d5d2cb;
  --color-base-35: #cbc8c0;
  --color-base-40: #c0bdb5;
  --color-base-50: #918e87;
  --color-base-60: #62666f;
  --color-base-70: #45484f;
  --color-base-100: #17181b;
  --color-accent-1: var(--color-accent);
  --color-accent-2: color-mix(in srgb, var(--color-accent) 84%, color(from var(--color-accent) srgb-linear clamp(0, clamp(0, (0.06 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.179129) * 1000000000, 1) - clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.65) * 1000000000, 1), 1) clamp(0, clamp(0, (0.06 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.179129) * 1000000000, 1) - clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.65) * 1000000000, 1), 1) clamp(0, clamp(0, (0.06 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.179129) * 1000000000, 1) - clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.65) * 1000000000, 1), 1)));
  --input-shadow: inset 0 0 0 1px rgba(23, 24, 27, 0.13), 0 1px 2px rgba(23, 24, 27, 0.04);
  --input-shadow-hover: inset 0 0 0 1px rgba(23, 24, 27, 0.22), 0 1px 2px rgba(23, 24, 27, 0.06);
  --shadow-xs: 0 1px 2px rgba(23, 24, 27, 0.08), 0 0 0 0.5px rgba(23, 24, 27, 0.07);
  --shadow-s: 0 1px 2px rgba(23, 24, 27, 0.06), 0 10px 28px rgba(23, 24, 27, 0.13);
  --shadow-l: 0 1px 2px rgba(23, 24, 27, 0.05), 0 22px 60px rgba(23, 24, 27, 0.24);
  --color-red: #c22a2b;
  --color-orange: #b53e00;
  --color-yellow: #925901;
  --color-green: #007630;
  --color-cyan: #017084;
  --color-blue: #1265c2;
  --color-purple: #5a3fd0;
  --color-pink: #a8416c;
  --color-red-rgb: 194, 42, 43;
  --color-orange-rgb: 181, 62, 0;
  --color-yellow-rgb: 146, 89, 1;
  --color-green-rgb: 0, 118, 48;
  --color-cyan-rgb: 1, 112, 132;
  --color-blue-rgb: 18, 101, 194;
  --color-purple-rgb: 90, 63, 208;
  --color-pink-rgb: 168, 65, 108;
}

.theme-dark {
  --background-secondary-alt: #2f2f34;
  --background-modifier-form-field: #1e1e22;
  --background-modifier-cover: rgba(0, 0, 0, 0.42);
  --interactive-normal: #2f2f34;
  --interactive-hover: #3f3f43;
  --mono-0: #000000;
  --mono-100: #ffffff;
  --mono-rgb-100: 255, 255, 255;
  --color-base-00: #161619;
  --color-base-05: #1a1a1e;
  --color-base-10: #1e1e22;
  --color-base-20: #242428;
  --color-base-25: #2a2a2e;
  --color-base-30: #2f2f34;
  --color-base-35: #3a3a3f;
  --color-base-40: #4a4a50;
  --color-base-50: #727278;
  --color-base-60: #9a9aa0;
  --color-base-70: #c9c9ce;
  --color-base-100: #f2f2f4;
  --text-selection: #1c2a3e;
  --color-accent-1: var(--color-accent);
  --color-accent-2: color-mix(in srgb, var(--color-accent) 84%, color(from var(--color-accent) srgb-linear clamp(0, clamp(0, (0.06 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.179129) * 1000000000, 1) - clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.65) * 1000000000, 1), 1) clamp(0, clamp(0, (0.06 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.179129) * 1000000000, 1) - clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.65) * 1000000000, 1), 1) clamp(0, clamp(0, (0.06 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) * 1000000000, 1) + clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.179129) * 1000000000, 1) - clamp(0, ((0.2126 * r + 0.7152 * g + 0.0722 * b) - 0.65) * 1000000000, 1), 1)));
  --interactive-accent-hover: var(--color-accent-2);
  --input-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  --input-shadow-hover: inset 0 0 0 1px rgba(255, 255, 255, 0.22);
  --shadow-xs: 0 1px 2px rgba(0, 0, 0, 0.5), 0 0 0 0.5px rgba(255, 255, 255, 0.1);
  --shadow-s: 0 12px 40px rgba(0, 0, 0, 0.6), 0 0 0 0.5px rgba(255, 255, 255, 0.14);
  --shadow-l: 0 24px 70px rgba(0, 0, 0, 0.65), 0 0 0 0.5px rgba(255, 255, 255, 0.14);
  --color-red: #ff7b72;
  --color-orange: #f2703e;
  --color-yellow: #cd880c;
  --color-green: #4cc97a;
  --color-cyan: #37a3b9;
  --color-blue: #4a98f7;
  --color-purple: #b4a8ff;
  --color-pink: #ef6897;
  --color-red-rgb: 255, 123, 114;
  --color-orange-rgb: 242, 112, 62;
  --color-yellow-rgb: 205, 136, 12;
  --color-green-rgb: 76, 201, 122;
  --color-cyan-rgb: 55, 163, 185;
  --color-blue-rgb: 74, 152, 247;
  --color-purple-rgb: 180, 168, 255;
  --color-pink-rgb: 239, 104, 151;
}

.is-mobile:where(.theme-light) {
  --background-modifier-form-field: #f0efeb;
  --background-modifier-form-field-hover: #f0efeb;
  --background-modifier-cover: rgba(17, 19, 24, 0.22);
  --interactive-normal: #ffffff;
  --interactive-hover: #eceded;
  --suggestion-background: #ffffff;
  --prompt-background: #ffffff;
  --modal-background: #f5f4f0;
  --settings-background: #f5f4f0;
  --setting-items-background: #ffffff;
}
.is-mobile:where(.theme-dark) {
  --background-modifier-form-field: #1e1e22;
  --background-modifier-form-field-hover: #1e1e22;
  --background-modifier-cover: rgba(0, 0, 0, 0.42);
  --interactive-normal: #2f2f34;
  --interactive-hover: #3f3f43;
  --suggestion-background: #2f2f34;
  --prompt-background: #2f2f34;
  --modal-background: #242428;
  --settings-background: #161619;
  --setting-items-background: #2f2f34;
}

.mod-macos {
  --input-radius: 7px;
  --search-input-radius: 7px;
  --modal-radius: 12px;
}
.mod-macos:where(.theme-light) {
  --interactive-normal: #ffffff;
  --interactive-hover: #eceded;
  --scrollbar-thumb-bg: rgba(23, 24, 27, 0.22);
  --input-shadow: inset 0 0 0 1px rgba(23, 24, 27, 0.13), 0 1px 2px rgba(23, 24, 27, 0.04);
  --input-shadow-hover: inset 0 0 0 1px rgba(23, 24, 27, 0.22), 0 1px 2px rgba(23, 24, 27, 0.06);
}
.mod-macos:where(.theme-dark) {
  --interactive-normal: #2f2f34;
  --interactive-hover: #3f3f43;
  --scrollbar-thumb-bg: rgba(255, 255, 255, 0.22);
  --input-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  --input-shadow-hover: inset 0 0 0 1px rgba(255, 255, 255, 0.22);
}

.is-android {
  --toggle-thumb-color: var(--text-on-accent);
}

body.theme-dark {
  --canvas-color: #78787e;
}

.is-mobile.theme-dark {
  --background-modifier-message: #36363c;
  --interactive-normal: #2f2f34;
  --interactive-hover: #3f3f43;
  --modal-background: #242428;
  --settings-background: #161619;
  --setting-items-background: #2f2f34;
  --color-base-00: #161619;
  --color-base-10: #1e1e22;
  --color-base-20: #242428;
  --modal-border-color: var(--background-modifier-border);
}

.is-mobile.theme-light {
  --color-base-100: #17181b;
}

:where(.theme-light) button.mod-warning, :where(.theme-light) button.mod-destructive.mod-cta, :where(.theme-light) .tooltip.mod-error {
  --text-on-accent: #ffffff;
}
:where(.theme-dark) button.mod-warning, :where(.theme-dark) button.mod-destructive.mod-cta, :where(.theme-dark) .tooltip.mod-error {
  --text-on-accent: #17181b;
}

:where(.theme-light) .canvas-node {
  --background-primary: #ffffff;
}
:where(.theme-dark) .canvas-node {
  --background-primary: #2f2f34;
}

input, textarea {
  --background-modifier-border: var(--orbit-edge);
}

.notice {
  --text-normal: #f2f2f4;
  --text-muted: #c9c9ce;
  --text-faint: #c9c9ce;
  --text-accent: #f2f2f4;
  --text-accent-hover: #c9c9ce;
  --interactive-accent: #f2f2f4;
  --interactive-accent-hover: #c9c9ce;
  --text-on-accent: #17181b;
  --interactive-normal: rgba(255, 255, 255, 0.12);
  --interactive-hover: rgba(255, 255, 255, 0.2);
  --background-modifier-border: rgba(255, 255, 255, 0.16);
  --link-color: #f2f2f4;
  --link-external-color: #f2f2f4;
  --text-selection: #1c2a3e;
}
`;
