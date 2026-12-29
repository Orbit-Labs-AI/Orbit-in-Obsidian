import assert from "node:assert/strict";
import { test } from "node:test";
import { holdsSecret, stripSecrets } from "../../src/shared/secret.ts";

const some = (length: number) => "a1B2c3D4e5F6g7H8".repeat(8).slice(0, length);
const keys = [
  "sk-ant-" + some(40), "sk-proj-" + some(40), "sk-" + some(32), "ghp_" + some(36), "github_pat_" + some(40), "glpat-" + some(20), "npm_" + some(36), "hf_" + some(34),
  "AIza" + some(35), "AKIA" + "ABCD1234EFGH5678", "xoxb-" + some(24), "Bearer " + some(24), "Basic " + "YWRhOnNwcmluZzIwMjY=", ["eyJ" + some(20), some(20), some(20)].join("."),
  "-----BEGIN " + "PRIVATE KEY-----\n" + some(64) + "\n-----END " + "PRIVATE KEY-----", "-----BEGIN " + "OPENSSH PRIVATE KEY-----\n" + some(64),
];

test("the usual forms of keys and tokens are recognized in the middle of a sentence and taken out of it", { tags: ["memory.write"] }, () => {
  for (const key of keys) {
    assert.ok(holdsSecret(`Lin uses ${key} for the press.`), key.slice(0, 12));
    const clean = stripSecrets(`Lin uses ${key} for the press.`);
    assert.ok(!clean.includes(key) && clean.startsWith("Lin uses ") && clean.includes("[redacted]"), clean);
  }
  assert.equal(stripSecrets("https://lin:spring@example.com/a?token=abc&b=1"), "https://lin:[redacted]@example.com/a?token=[redacted]&b=1");
});

test("a password that is named as one is recognized in both languages, and stays readable as a sentence", { tags: ["memory.write"] }, () => {
  for (const words of ["The password is Harbour2026.", "password: spring#guide", "Wi-Fi 密码：harbour2026", "登录口令是 Spring!2026", "密钥=a1b2c3d4", "API key: 9f8e7d6c5b"]) assert.ok(holdsSecret(words), words);
  assert.equal(stripSecrets("Wi-Fi 密码：harbour2026，下周换"), "Wi-Fi 密码：[redacted]，下周换");
});

test("provider environment variables, subscription fields and standalone Google OAuth tokens are recognized and redacted", { tags: ["alphaino.chat"] }, () => {
  const payload = "synthetic".repeat(3);
  for (const label of ["OPENAI_API_KEY", "GEMINI_API_KEY", "DEEPSEEK_API_KEY", "GOOGLE_REFRESH_TOKEN", "OAUTH_ACCESS_TOKEN", "oauth_token", "subscription_token"]) {
    for (const value of [label + "=" + payload, JSON.stringify({ [label]: payload })]) {
      assert.ok(holdsSecret(value), label);
      assert.equal(stripSecrets(value), value.replace(payload, "[redacted]"), label);
    }
  }
  for (const prefix of ["ya29.", "1//0g"]) {
    const value = "Before " + prefix + payload + " after";
    assert.ok(holdsSecret(value));
    assert.equal(stripSecrets(value), "Before [redacted] after");
  }
});

test("ordinary sentences are left alone, also those that speak about passwords, keys and the basics", { tags: ["memory.write"] }, () => {
  for (const words of [
    "Set OPENAI_API_KEY before starting.", "The OAuth token expires soon.", "Choose subscription_token in settings.", "An example: 1//2, ya29. and a short note.", "myapi_key=ordinary",
    "Basic requirements for Atlas are settled.", "The password is required!", "Lin keeps the password in the safe.", "密码由林保管", "The key point is the labels.", "Ask Ann for the API key.",
    "The secret key: ask Lin first.", "North Press prints 12,000 labels by 2027-01-04.", "See https://example.com/plan?page=2#labels.", "file:Projects/Atlas/Meeting 2026-12-03.md", "desk-research-for-the-harbour-guide",
  ]) { assert.ok(!holdsSecret(words), words); assert.equal(stripSecrets(words), words); }
});
