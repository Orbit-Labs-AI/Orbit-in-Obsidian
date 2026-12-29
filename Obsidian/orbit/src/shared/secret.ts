const forms: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----)?/g,
  /\bsk-ant-[A-Za-z0-9_-]{12,}\b/g,
  /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bnpm_[A-Za-z0-9]{30,}\b/g,
  /\bhf_[A-Za-z0-9]{30,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  /((?:\b|_)(?:(?:access|refresh|id|session|oauth|subscription)[_-]?token|api[_-]?key|client[_-]?secret)\b["']?\s*[:=]\s*["']?)(?!\[redacted\])[^"'\s,;}&#]+/gi,
  /(?<![\w./])(?:ya29\.[A-Za-z0-9._~-]{11,}|1\/\/[A-Za-z0-9._~-]{19,})[A-Za-z0-9_~-]/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\bBasic\s+(?=[A-Za-z0-9+/=]*[0-9=])[A-Za-z0-9+/=]{12,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /(\bhttps?:\/\/[^\s/:@]+:)[^\s/@]+@/gi,
  /([?&](?:api[_-]?key|token|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|auth)=)[^&#\s]+/gi,
  /((?:\b(?:password|passwd|passphrase|passcode|pwd|api[ _-]?key|access[ _-]?token|client[ _-]?secret|secret[ _-]?key)\b|密码|口令|密钥|令牌)\s*(?:is\b|=|:|：|是|为)\s*["'“‘「]?)(?!\[redacted\])(?=[\x21-\x7e]*[A-Za-z])(?=[\x21-\x7e]*(?:\d|[!#$%^&*+@~][\x21-\x7e]))[\x21-\x7e]{6,}/gi,
];

/** The usual forms of passwords, keys and tokens. What must never keep or show one asks here. */
export const holdsSecret = (text: string): boolean => forms.some(form => text.search(form) >= 0);

export function stripSecrets(text: string): string {
  let out = text;
  for (const form of forms) out = out.replace(form, (_: string, before?: string | number) =>
    typeof before !== "string" ? "[redacted]" : before.startsWith("http") ? `${before}[redacted]@` : `${before}[redacted]`);
  return out;
}
