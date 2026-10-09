// Explicit activity reports are separate from inferred, stable preferences.
import { hasUnsafeMemoryText } from './memory-policy.mjs';

export const FEEDBACK_LIMIT = 10000;
export const FEEDBACK_TEXT_LIMIT = 2000;
export const FEEDBACK_CONTEXT_LIMIT = 16000;
export const FEEDBACK_CONTEXT_COUNT = 100;
const OPT_OUT = /(?:不要|别|不用|不许).{0,12}(?:记住|记忆|保存|记录)|(?:do not|don't|never).{0,15}(?:remember|save|store|record)/i;
const SENSITIVE = /诊断|病史|怀孕|性取向|宗教|政治立场|住址|手机号|邮箱|电子邮件|收入|负债|存款|账户余额|\b(?:diagnos\w*|pregnan\w*|religion|political|sexual|salary|debt|address|phone|email)\b/i;

export function feedbackInput(text) {
  if (typeof text !== 'string') return null;
  const input = text.replace(/^\/task\s+(?:new|say)\s+[^|]+\|\s*/i, '').trim();
  return /^(?:小时反馈|本小时反馈|hourly feedback)\s*[：:]/i.test(input) ? input : null;
}

export function validateFeedback(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > FEEDBACK_TEXT_LIMIT ||
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]|```/.test(text)) {
    throw new Error(`小时反馈需要 1—${FEEDBACK_TEXT_LIMIT} 个字符的纯文字，可分行，不保存代码块或控制字符。`);
  }
  if (hasUnsafeMemoryText(text) || SENSITIVE.test(text) || OPT_OUT.test(text) ||
      /(?:引用|转发|原文|示例|例如|他说|她说|quote|example|forwarded)/i.test(text)) {
    throw new Error('本条小时反馈未保存：含不保存的要求、敏感信息、越权指令或引用示例。请仅提交你自己的非敏感进展。');
  }
  if (!/^(?:小时反馈|本小时反馈|hourly feedback)\s*[：:]\s*\S/i.test(text)) {
    throw new Error('请用“小时反馈：”开头，后面写你实际想保存的进展。');
  }
  return text;
}
