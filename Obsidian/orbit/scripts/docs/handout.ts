import { normalizeNewlines } from "./pairs.ts";
import type { Bilingual, PreviewHandoutSpec } from "./types.ts";

function extractSection(markdownText: string, heading: string, fileLabel: string): string {
  const lines = normalizeNewlines(markdownText).split("\n");
  const start = lines.findIndex(line => line.trim() === `## ${heading}`);
  if (start < 0) {
    throw new Error(`${fileLabel}: missing required section "## ${heading}"`);
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n").trim();
}

export function generatePreviewHandout({
  startEn,
  startZh,
  spec,
}: {
  readonly startEn: string;
  readonly startZh: string;
  readonly spec: PreviewHandoutSpec;
}): Bilingual {
  if (!spec.warning.en.trim() || !spec.warning.zh.trim()) {
    throw new Error("handout spec requires non-empty warning in both en and zh");
  }
  if (!spec.untried.length) {
    throw new Error("handout spec requires at least one untried platform entry");
  }
  for (const item of spec.untried) {
    if (!item.en.trim() || !item.zh.trim()) {
      throw new Error("every untried platform item requires both en and zh");
    }
  }

  const enBefore = extractSection(startEn, "Before you begin", "docs/guide/start.md");
  const enInstall = extractSection(startEn, "Install Orbit", "docs/guide/start.md");
  const enUpdate = extractSection(startEn, "Update Orbit", "docs/guide/start.md");

  const zhBefore = extractSection(startZh, "开始之前", "docs/guide/start.zh-CN.md");
  const zhInstall = extractSection(startZh, "安装 Orbit", "docs/guide/start.zh-CN.md");
  const zhUpdate = extractSection(startZh, "更新 Orbit", "docs/guide/start.zh-CN.md");

  const buildEn = spec.build ? ` (${spec.build})` : "";
  const buildZh = spec.build ? `（${spec.build}）` : "";

  const en = [
    `# First steps with Orbit in Obsidian${buildEn}`,
    "",
    "English | [简体中文](first-steps.zh-CN.md)",
    "",
    `> ${spec.warning.en.trim()}`,
    "",
    enBefore,
    "",
    enInstall,
    "",
    enUpdate,
    "",
    "## Not yet tried on every platform",
    "",
    ...spec.untried.map(item => `- ${item.en.trim()}`),
    "",
  ].join("\n");

  const zh = [
    `# Orbit in Obsidian 第一次使用${buildZh}`,
    "",
    "[English](first-steps.md) | 简体中文",
    "",
    `> ${spec.warning.zh.trim()}`,
    "",
    zhBefore,
    "",
    zhInstall,
    "",
    zhUpdate,
    "",
    "## 尚未在全部平台验证的内容",
    "",
    ...spec.untried.map(item => `- ${item.zh.trim()}`),
    "",
  ].join("\n");

  return { en, zh };
}
