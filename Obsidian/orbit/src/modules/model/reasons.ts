import type { BilingualText, ReasonDetail, Refusal, RefusalCode } from "./types.ts";

const TEXTS: Readonly<Record<RefusalCode, BilingualText>> = Object.freeze({
  "account-required": {
    zh: "请明确选择一个账号。",
    en: "Choose an explicit account.",
  },
  "account-not-found": {
    zh: "所选账号不存在或已被移除。",
    en: "The selected account does not exist or was removed.",
  },
  "account-provider-mismatch": {
    zh: "所选账号不属于该模型服务商。",
    en: "The selected account does not belong to this model provider.",
  },
  "account-revoked": {
    zh: "该账号的授权已撤销，请重新连接或更换账号。",
    en: "This account has been revoked. Reconnect it or choose another account.",
  },
  "account-expired": {
    zh: "该账号的登录已过期，请重新登录。",
    en: "This account sign-in has expired. Sign in again.",
  },
  "account-secret-missing": {
    zh: "钥匙串中找不到该账号对应的 API 密钥。",
    en: "The API key for this account is missing from the keychain.",
  },
  "account-unavailable": {
    zh: "该账号当前不可用。",
    en: "This account is currently unavailable.",
  },
  "stale-account-selection": {
    zh: "该账号状态已变更，请重新确认选择。",
    en: "This account changed since it was selected. Reconfirm your choice.",
  },
  "provider-not-found": {
    zh: "当前目录中没有这个模型服务商。",
    en: "This model provider is not present in the current catalogue.",
  },
  "provider-unverified": {
    zh: "该模型服务商尚未在 Orbit 中完成验证，暂不可用。",
    en: "This model provider is not yet verified for Orbit.",
  },
  "subscription-prohibited-by-provider": {
    zh: "服务商条款不允许第三方应用使用该订阅登录，请改用 API 密钥。",
    en: "Provider terms do not allow third-party apps to offer this subscription sign-in. Use an API key instead.",
  },
  "subscription-terms-unverified": {
    zh: "该订阅登录在 Orbit 中的使用许可尚未验证，暂不可用。",
    en: "Permission to use this subscription sign-in in Orbit has not been verified yet.",
  },
  "oauth-client-unregistered": {
    zh: "Orbit 尚未为该服务商注册并通过审批的登录客户端。",
    en: "Orbit does not yet have a registered and approved sign-in client for this provider.",
  },
  "oauth-node-only-on-phone": {
    zh: "通过其他程序登录需要电脑，在手机或平板上请使用 API 密钥。",
    en: "Signing in through another program requires a computer. Use an API key on a phone or tablet."
  },
  "bedrock-unsupported-on-phone": {
    zh: "使用 Amazon Bedrock 需要电脑，手机和平板不支持。",
    en: "Amazon Bedrock requires a computer, not a phone or tablet."
  },
  "ambient-unavailable-on-phone": {
    zh: "使用本机环境中的凭据需要电脑，手机和平板不支持。",
    en: "Credentials from the local environment require a computer, not a phone or tablet."
  },
  "secret-storage-unavailable": {
    zh: "当前设备没有可用的密钥存储。",
    en: "No secret storage is available on this device.",
  },
  "invalid-secret-ref": {
    zh: "密钥名称只能包含小写字母、数字和连字符，不能直接填写密钥原文。",
    en: "Secret names may only use lowercase letters, digits, and dashes; never pass a raw secret.",
  },
  "auth-method-unsupported": {
    zh: "该模型服务商不支持所选认证方式。",
    en: "This model provider does not support the chosen authentication method.",
  },
  "host-action-unavailable": {
    zh: "当前宿主未提供此账号操作。",
    en: "This account action is not provided by the current host.",
  },
  "model-not-found": {
    zh: "该模型服务商目录下找不到所选模型。",
    en: "The selected model was not found in this provider catalogue.",
  },
  "stale-model-selection": {
    zh: "目录已更新，先前选择的模型已不在可用列表中。",
    en: "The catalogue changed and the previously selected model is no longer listed.",
  },
  "model-type-mismatch": {
    zh: "该模型类型不支持当前用途。",
    en: "This model type does not match the requested operation.",
  },
  "model-not-available-for-account": {
    zh: "当前账号无权使用所选模型。",
    en: "The selected model is not available for this account.",
  },
  "unsupported-thinking-level": {
    zh: "所选模型不支持该思考档位。",
    en: "The selected model does not support that thinking level.",
  },
  "image-attachment-unsupported": {
    zh: "所选模型只支持文字输入，不能发送图片附件。",
    en: "The selected model accepts text only and cannot receive image attachments.",
  },
  "unsupported-attachment-kind": {
    zh: "该附件需先转换为文字或图片后才能发送给模型。",
    en: "This attachment must be extracted to text or image before sending to a model.",
  },
  "too-many-images-per-message": {
    zh: "单条消息中的图片数量超过该模型限额。",
    en: "The number of images in a single message exceeds this model's limit.",
  },
  "too-many-images-per-request": {
    zh: "本次请求的图片总数超过该模型限额。",
    en: "The total number of images in this request exceeds this model's limit.",
  },
  "request-bytes-exceeded": {
    zh: "请求体积超过该模型限额。",
    en: "The request size exceeds this model's byte limit.",
  },
  "invalid-output-token-limit": {
    zh: "输出 Token 限额必须是大于 0 的整数。",
    en: "Output token limit must be a positive integer.",
  },
  "output-token-limit-exceeded": {
    zh: "输出 Token 限额超过该模型的最大输出长度。",
    en: "Output token limit exceeds this model's maximum output tokens.",
  },
  "hard-output-limit-unsupported": {
    zh: "当前路线、账号方式或所选上限不支持强制输出 Token 限额，仅可使用长度提示或更高上限。",
    en: "This route, sign-in method, or requested cap cannot enforce a hard output token limit; use length guidance or a supported cap.",
  },
  "invalid-selection": {
    zh: "所选参数无效。",
    en: "The selection input is invalid.",
  },
});

export function isRefusalCode(value: unknown): value is RefusalCode {
  return typeof value === "string" && Object.hasOwn(TEXTS, value);
}

export function reasonFor(code: RefusalCode): ReasonDetail {
  return Object.freeze({
    code,
    text: Object.freeze({ ...TEXTS[code] }),
  });
}

export function refuse(code: RefusalCode): Refusal {
  const detail = reasonFor(code);
  return Object.freeze({
    ok: false as const,
    code: detail.code,
    text: detail.text,
  });
}
