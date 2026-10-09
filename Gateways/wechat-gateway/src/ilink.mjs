// iLink wire protocol adapted from wechat-clawbot / Tencent openclaw-weixin (MIT).
// See NOTICE for attribution. No DSH or OpenClaw runtime is required.
import { randomBytes } from 'node:crypto';
import manifest from '../package.json' with { type: 'json' };

export const LOGIN_BASE = 'https://ilinkai.weixin.qq.com';
export function trustedBase(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.weixin.qq.com') ||
      url.username || url.password || url.port || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Untrusted iLink endpoint');
  }
  return url.origin;
}
export class ILinkError extends Error {
  constructor(code) { super(`iLink request failed (${code})`); this.code = code; }
}
export function parseWire(text) {
  // iLink message IDs can exceed MAX_SAFE_INTEGER. Preserve the original digits.
  return JSON.parse(text, (_key, value, context) =>
    typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)
      ? context.source : value);
}
export class ILink {
  constructor(credentials = {}, fetchFn = fetch) {
    this.baseUrl = trustedBase(credentials.baseUrl || LOGIN_BASE);
    this.token = credentials.token;
    this.fetch = fetchFn;
  }
  async request(endpoint, { body, timeout = 15000, signal, baseUrl = this.baseUrl } = {}) {
    const headers = { 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': '256' };
    if (body !== undefined) {
      Object.assign(headers, {
        'Content-Type': 'application/json', AuthorizationType: 'ilink_bot_token',
        'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64'),
      });
      if (this.token) headers.Authorization = `Bearer ${this.token}`;
    }
    const deadline = AbortSignal.timeout(timeout);
    const response = await this.fetch(new URL(endpoint, trustedBase(baseUrl) + '/'), {
      method: body === undefined ? 'GET' : 'POST', headers,
      body: body === undefined ? undefined : JSON.stringify({
        ...body, base_info: { channel_version: manifest.version, bot_agent: `PiWeChatGateway/${manifest.version}` },
      }),
      signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
      redirect: 'error',
    });
    if (!response.ok) throw new ILinkError(`HTTP_${response.status}`);
    const data = parseWire(await response.text());
    if (data.errcode || data.ret) throw new ILinkError(data.errcode || data.ret);
    return data;
  }
  async updates(cursor, signal) {
    try { return await this.request('ilink/bot/getupdates', { body: { get_updates_buf: cursor }, timeout: 35000, signal }); }
    catch (error) {
      if (error.name === 'TimeoutError' && !signal?.aborted) return { msgs: [], get_updates_buf: cursor };
      throw error;
    }
  }
  send(to, text, context, clientId, signal) {
    return this.sendItem(to, { type: 1, text_item: { text } }, context, clientId, signal);
  }
  sendItem(to, item, context, clientId, signal) {
    if (!context) throw new ILinkError('MISSING_CONTEXT');
    return this.request('ilink/bot/sendmessage', { signal, body: { msg: {
      from_user_id: '', to_user_id: to, client_id: clientId,
      message_type: 2, message_state: 2,
      item_list: [item], context_token: context,
    } } });
  }
  notify(start, signal) {
    return this.request(`ilink/bot/msg/notify${start ? 'start' : 'stop'}`, { body: {}, timeout: 5000, signal });
  }
  qr() {
    return this.request('ilink/bot/get_bot_qrcode?bot_type=3', { body: { local_token_list: [] } });
  }
  qrStatus(qrcode, baseUrl, verifyCode) {
    const query = new URLSearchParams({ qrcode });
    if (verifyCode) query.set('verify_code', verifyCode);
    return this.request(`ilink/bot/get_qrcode_status?${query}`, { timeout: 35000, baseUrl });
  }
}
