import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, createCipheriv, randomBytes, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { privateDir, stateDir } from './util.mjs';
import { mediaKind, safeName, MAX_FILE_BYTES } from './media-types.mjs';
import { normalizeVideo, probeMedia, audioWav, silkCodec } from './media-process.mjs';

export class OutboundMediaError extends Error {
  constructor(code, message = '附件未能发送，请换一个文件重试。', permanent = true) { super(message); this.code = code; this.permanent = permanent; }
}
export function readRegularFile(file, limit = MAX_FILE_BYTES) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || !stat.size || stat.size > limit) throw new Error();
    const bytes = Buffer.alloc(stat.size + 1); let total = 0, n;
    while (total < bytes.length && (n = fs.readSync(fd, bytes, total, bytes.length - total, null)) > 0) total += n;
    if (total !== stat.size) throw new Error();
    return bytes.subarray(0, total);
  } catch { throw new OutboundMediaError('INVALID_OUTPUT_FILE', '附件不存在、为空、超过大小限制，或不是普通文件。'); }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
// Folders that are never attached: SSH keys and Pi transcripts. The runner passes
// its own sessions folder; the configured state directory reaches the Pi child
// through PI_WECHAT_STATE_DIR. Each folder is also checked with links resolved.
function privateFolders(config) {
  const home = os.homedir();
  return [path.join(home, '.ssh'), config.sessionDir, path.join(stateDir, 'sessions'), path.join(home, '.local/state/pi-wechat-gateway/sessions')]
    .filter(Boolean).flatMap(dir => { try { return [dir, fs.realpathSync(dir)]; } catch { return [dir]; } });
}
function sensitivePath(file, folders) {
  return /(?:^|\/)(?:\.env(?:\.[^/]*)?|auth\.json|mcp-auth\.json|credentials\.json|gateway\.sqlite(?:-wal|-shm)?|id_rsa|id_ed25519)$/.test(file)
    || folders.some(dir => file.startsWith(dir + path.sep));
}
export async function stageMedia(file, options, root, config = {}, signal) {
  signal?.throwIfAborted();
  if (!path.isAbsolute(file)) throw new OutboundMediaError('ABSOLUTE_PATH_REQUIRED', '请提供需要发送的本地文件绝对路径。');
  let source;
  try { source = fs.realpathSync(file); } catch { throw new OutboundMediaError('MISSING_OUTPUT_FILE'); }
  const folders = privateFolders(config);
  if (sensitivePath(source, folders) || sensitivePath(path.resolve(file), folders)) throw new OutboundMediaError('PRIVATE_OUTPUT_FILE', '认证信息或私有会话文件不能作为附件发送。');
  const bytes = readRegularFile(source), inferred = mediaKind(source);
  const kind = options.kind && options.kind !== 'auto' ? options.kind : ['image', 'video'].includes(inferred) ? inferred : 'file';
  if (!['image', 'video', 'voice', 'file'].includes(kind)) throw new OutboundMediaError('INVALID_MEDIA_KIND');
  const dir = privateDir(path.join(fs.realpathSync(privateDir(root)), randomUUID()));
  const original = path.join(dir, 'source' + path.extname(source).slice(0, 12));
  let fileName = safeName(options.name || path.basename(source)), output = original, duration;
  try {
    fs.writeFileSync(original, bytes, { mode: 0o600, flag: 'wx' });
    if (kind === 'image') {
      output = path.join(dir, 'image.jpg');
      const image = await sharp(bytes, { limitInputPixels: 24000000, animated: false, failOn: 'warning' }).timeout({ seconds: 15 })
        .rotate().resize(1920, 1920, { fit: 'inside', withoutEnlargement: true }).flatten({ background: 'white' }).jpeg({ quality: 82 }).toBuffer();
      if (image.length > 2 * 1024 * 1024) throw new OutboundMediaError('IMAGE_OUTPUT_TOO_LARGE');
      fs.writeFileSync(output, image, { mode: 0o600, flag: 'wx' }); fileName = path.parse(fileName).name + '.jpg';
    } else if (kind === 'video') {
      output = path.join(dir, 'video.mp4');
      duration = (await normalizeVideo(original, output, config, signal)).duration; fileName = path.parse(fileName).name + '.mp4';
    } else if (kind === 'voice') {
      const info = await probeMedia(original, config, signal);
      if (!info.audio || info.duration > 60) throw new OutboundMediaError('VOICE_TOO_LONG', '语音消息最多 60 秒；较长音频请作为文件发送。');
      const wav = await audioWav(original, path.join(dir, 'voice.wav'), config, signal);
      output = await silkCodec('encode', wav, path.join(dir, 'voice.silk'), signal);
      duration = info.duration; fileName = path.parse(fileName).name + '.silk';
    }
    signal?.throwIfAborted();
    const payload = readRegularFile(output);
    const media = { kind, path: output, name: safeName(fileName), size: payload.length,
      sha256: createHash('sha256').update(payload).digest('hex'), ...(duration ? { duration } : {}),
      caption: String(options.caption || '').slice(0, 1000) };
    // No longer depend on mutable original files, even if the agent edits them.
    for (const name of fs.readdirSync(dir)) if (path.join(dir, name) !== output) fs.unlinkSync(path.join(dir, name));
    return media;
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    if (error instanceof OutboundMediaError) throw error;
    throw new OutboundMediaError(signal?.aborted ? 'MEDIA_ABORTED' : 'MEDIA_PREPARE_FAILED');
  }
}
export function validateStaged(media, root) {
  if (!media || !['image', 'video', 'voice', 'file'].includes(media.kind) || typeof media.path !== 'string'
      || !/^[a-f0-9]{64}$/.test(media.sha256 || '') || !Number.isSafeInteger(media.size) || media.size < 1 || media.size > MAX_FILE_BYTES) throw new OutboundMediaError('INVALID_STAGED_MEDIA');
  let resolved, trustedRoot;
  try { resolved = fs.realpathSync(media.path); trustedRoot = fs.realpathSync(root); } catch { throw new OutboundMediaError('MISSING_STAGED_MEDIA'); }
  if (!resolved.startsWith(trustedRoot + path.sep) || resolved !== path.resolve(media.path)) throw new OutboundMediaError('UNTRUSTED_STAGED_MEDIA');
  const bytes = readRegularFile(resolved);
  if (bytes.length !== media.size || createHash('sha256').update(bytes).digest('hex') !== media.sha256) throw new OutboundMediaError('CHANGED_STAGED_MEDIA');
  return bytes;
}
export function cdnUploadUrl(grant, filekey) {
  let url;
  try {
    if (grant.upload_full_url && (typeof grant.upload_full_url !== 'string' || grant.upload_full_url.length > 16000)) throw new Error();
    url = grant.upload_full_url?.trim() ? new URL(grant.upload_full_url.trim()) : new URL('https://novac2c.cdn.weixin.qq.com/c2c/upload');
    if (!grant.upload_full_url?.trim()) {
      if (typeof grant.upload_param !== 'string' || !grant.upload_param || grant.upload_param.length > 16000) throw new Error();
      url.searchParams.set('encrypted_query_param', grant.upload_param); url.searchParams.set('filekey', filekey);
    }
    if (url.protocol !== 'https:' || url.hostname !== 'novac2c.cdn.weixin.qq.com' || url.port || url.username || url.password || url.hash || !url.pathname.startsWith('/c2c/')) throw new Error();
  } catch { throw new OutboundMediaError('UNTRUSTED_UPLOAD_URL'); }
  return url.href;
}
export async function uploadStaged(api, media, to, root, signal) {
  const bytes = validateStaged(media, root), key = randomBytes(16), filekey = randomBytes(16).toString('hex');
  const cipher = createCipheriv('aes-128-ecb', key, null), ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const grant = await api.request('ilink/bot/getuploadurl', { signal, body: { filekey, media_type: { image: 1, video: 2, file: 3, voice: 4 }[media.kind],
    to_user_id: to, rawsize: bytes.length, rawfilemd5: createHash('md5').update(bytes).digest('hex'), filesize: ciphertext.length,
    no_need_thumb: true, aeskey: key.toString('hex') } });
  const deadline = AbortSignal.timeout(120000);
  let response;
  try {
    response = await api.fetch(cdnUploadUrl(grant, filekey), { method: 'POST', redirect: 'error', credentials: 'omit',
      headers: { 'Content-Type': 'application/octet-stream' }, body: ciphertext, signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
  } catch (error) {
    if (error instanceof OutboundMediaError) throw error;
    throw new OutboundMediaError('CDN_UPLOAD_FAILED', undefined, false);
  }
  await response.body?.cancel();
  if (!response.ok) throw new OutboundMediaError(`CDN_HTTP_${response.status}`, undefined, response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status));
  const param = response.headers.get('x-encrypted-param');
  if (!param || param.length > 16000) throw new OutboundMediaError('MISSING_DOWNLOAD_PARAM', undefined, false);
  // Tencent's uploader encodes the ASCII hex key (not the raw key) as base64.
  const reference = { encrypt_query_param: param, aes_key: Buffer.from(key.toString('hex')).toString('base64'), encrypt_type: 1 };
  if (media.kind === 'image') return { type: 2, image_item: { media: reference, mid_size: ciphertext.length } };
  if (media.kind === 'video') return { type: 5, video_item: { media: reference, video_size: ciphertext.length } };
  if (media.kind === 'voice') return { type: 3, voice_item: { media: reference, encode_type: 6, sample_rate: 16000, bits_per_sample: 16, playtime: Math.ceil((media.duration || 0) * 1000) } };
  return { type: 4, file_item: { media: reference, file_name: safeName(media.name), len: String(bytes.length) } };
}
