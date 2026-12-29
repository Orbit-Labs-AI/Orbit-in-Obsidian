import type { Name } from "../registry.ts";

/** Pi's names in plain words. A level that isn't here is shown by the name the model gives it. */
const levels: Readonly<Record<string, Name>> = {
  off: { zh: "不思考", en: "No thinking" }, minimal: { zh: "极低", en: "Minimal" }, low: { zh: "低", en: "Low" }, medium: { zh: "中", en: "Medium" },
  high: { zh: "高", en: "High" }, xhigh: { zh: "很高", en: "Very high" }, max: { zh: "最高", en: "Highest" },
};
export const levelName = (level: string): Name => levels[level] ?? { zh: level, en: level };

const publishedNames = new Map([
  ["deepseek/deepseek-flash", "DeepSeek V4.1 Flash"],
  ["minimax/DeepSeek-Flash", "DeepSeek V4.1 Flash 1214"],
  ["openrouter/deepseek/deepseek-v4-pro", "DeepSeek: DeepSeek V4 Pro 0423"],
  ["openrouter/google/gemini-4-neon", "Google: Gemini 4 Neon"],
  ["openrouter/mistralai/mistral-large-2512", "Mistral: Mistral Large 3 2512"],
  ["openrouter/moonshotai/kimi-k2.6", "MoonshotAI: Kimi K2.6"],
  ["openrouter/openai/gpt-5.4", "OpenAI: GPT-5.4"],
  ["groq/openai/gpt-oss-safeguard-20b", "Safety GPT OSS 20B"],
  ["mistral/codestral-2508", "Codestral 25.08"],
  ["mistral/ministral-14b-2512", "Ministral 3 14B"],
  ["mistral/ministral-14b-latest", "Ministral 3 14B (latest)"],
  ["mistral/ministral-3b-2512", "Ministral 3 3B"],
  ["mistral/ministral-3b-latest", "Ministral 3 3B (latest)"],
  ["mistral/ministral-8b-2512", "Ministral 3 8B"],
  ["mistral/ministral-8b-latest", "Ministral 3 8B (latest)"],
  ["mistral/mistral-large-2512", "Mistral Large 3"],
  ["mistral/mistral-medium-2604", "Mistral Medium 3.5"],
  ["mistral/mistral-small-2603", "Mistral Small 4"],
  ["mistral/voxtral-small-2507", "Voxtral Small"],
  ["mistral/zai-glm-5-3", "GLM-5.3"],
  ["mistral/zai-glm-5-3-flash", "GLM-5.3-Flash"],
  ["mistral/zai-glm-5-4", "GLM-5.4"],
]);

/** "google/gemini-4-neon" as its maker writes it, Gemini 4 Neon, where only the identifier was kept. */
export const modelTitle = (id: string): string => publishedNames.get(id) ?? id.slice(id.lastIndexOf("/") + 1)
  .replace(/-(20\d{6}|20\d\d-\d\d-\d\d)$/, "").replace(/(\d)-(?=\d(?:-|$))/g, "$1.")
  .split("-").map(word => word === "gpt" ? "GPT" : /^o?\d/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)).join(" ").replace(/^GPT /, "GPT-");
