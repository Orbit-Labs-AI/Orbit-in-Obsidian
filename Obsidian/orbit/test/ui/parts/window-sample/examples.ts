import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { samples } from "../../../../src/modules/ui/theme.ts";
import { WindowSample } from "../../../../src/ui/parts/window-sample/window-sample.ts";

export const examples: readonly Example[] = [
  { name: ["现在的窗口", "The window as it is now"], shows: ["rest"], draw: () => createElement(WindowSample, {}) },
  { name: ["Orbit 的外观，深色", "Orbit's own look, dark"], shows: ["colors"], draw: () => createElement(WindowSample, { colors: samples.dark }) },
];
