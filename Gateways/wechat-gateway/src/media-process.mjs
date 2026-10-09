import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export class MediaProcessError extends Error {
  constructor(code, message = '媒体处理未完成，请换一个文件重试。') { super(message); this.code = code; }
}
export function executable(name, config = {}) {
  return config[`${name}Executable`] || ['/opt/homebrew/bin/', '/usr/local/bin/', '/usr/bin/'].map(dir => dir + name).find(file => fs.existsSync(file)) || name;
}
export function runMediaProcess(command, args, { signal, timeout = 60000, maxOutput = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new MediaProcessError('MEDIA_ABORTED')); return; }
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = []; let size = 0, failed = false, escalation;
    const stop = () => {
      failed = true; child.kill('SIGTERM');
      escalation ||= setTimeout(() => child.kill('SIGKILL'), 2000); escalation.unref();
    };
    const timer = setTimeout(stop, timeout);
    signal?.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', data => { size += data.length; if (size > maxOutput) stop(); else chunks.push(data); });
    child.stderr.resume(); // decoder diagnostics can contain private paths
    child.on('error', () => { failed = true; });
    child.on('close', code => {
      clearTimeout(timer); clearTimeout(escalation); signal?.removeEventListener('abort', stop);
      if (failed || code !== 0) reject(new MediaProcessError(signal?.aborted ? 'MEDIA_ABORTED' : 'MEDIA_PROCESS_FAILED'));
      else resolve(Buffer.concat(chunks));
    });
  });
}
const LOCAL_INPUT = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mov,matroska,webm,avi,mpeg,mpegts,flv,ogg,wav,mp3,flac,aac,amr,s16le'];
export async function probeMedia(file, config = {}, signal) {
  try {
    const data = await runMediaProcess(executable('ffprobe', config), ['-v', 'error', ...LOCAL_INPUT, '-show_format', '-show_streams', '-of', 'json', file], { signal, timeout: 15000 });
    const info = JSON.parse(data), duration = Number(info.format?.duration || info.streams?.find(stream => Number(stream.duration) > 0)?.duration);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 600) throw new Error();
    const video = info.streams?.find(stream => stream.codec_type === 'video');
    if (video && (!video.width || !video.height || video.width * video.height > 24000000)) throw new Error();
    return { duration, video: Boolean(video), audio: info.streams?.some(stream => stream.codec_type === 'audio') || false };
  } catch { throw new MediaProcessError('INVALID_AV_MEDIA', '音视频无法读取，或超过 10 分钟/分辨率限制。请截取需要的片段后重发。'); }
}
export function pcm16Wav(pcm, sampleRate) {
  if (![8000, 12000, 16000, 24000, 32000, 44100, 48000].includes(sampleRate) || !pcm.length || pcm.length % 2 || pcm.length > sampleRate * 2 * 600) throw new MediaProcessError('INVALID_PCM');
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40); return Buffer.concat([header, pcm]);
}
export async function videoFrames(file, dir, config = {}, signal) {
  const info = await probeMedia(file, config, signal);
  if (!info.video) throw new MediaProcessError('MISSING_VIDEO');
  const frames = [], count = Math.min(6, Math.max(1, Math.ceil(info.duration)));
  for (let index = 0; index < count; index++) {
    let time = count === 1 ? 0 : Math.max(0, info.duration - 1) * index / (count - 1);
    const output = path.join(dir, `frame-${index + 1}.jpg`);
    const extract = at => runMediaProcess(executable('ffmpeg', config), ['-nostdin', '-v', 'error', '-y', ...LOCAL_INPUT, '-ss', String(at), '-i', file,
      '-threads', '1', '-frames:v', '1', '-vf', 'scale=1280:1280:force_original_aspect_ratio=decrease', '-q:v', '3', '-fs', '2000000', output], { signal, timeout: 20000 });
    await extract(time);
    // Sparse or still-frame videos may have no frame after the seek position.
    if (!fs.existsSync(output)) { time = 0; await extract(0); }
    fs.chmodSync(output, 0o600); frames.push({ path: output, time: Math.round(time * 100) / 100 });
  }
  return { ...info, frames };
}
export async function audioWav(file, output, config = {}, signal) {
  await runMediaProcess(executable('ffmpeg', config), ['-nostdin', '-v', 'error', '-y', ...LOCAL_INPUT, '-i', file,
    '-vn', '-t', '600', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', '-fs', '20000000', output], { signal });
  fs.chmodSync(output, 0o600); return output;
}
export async function silkCodec(operation, input, output, signal) {
  await runMediaProcess(process.execPath, ['--max-old-space-size=128', fileURLToPath(new URL('./silk-worker.mjs', import.meta.url)), operation, input, output], { signal, timeout: 20000 });
  fs.chmodSync(output, 0o600); return output;
}
export async function transcribeAudio(file, config = {}, signal) {
  if (!config.transcribeCommand) return null;
  const [command, ...args] = config.transcribeCommand;
  try {
    const result = await runMediaProcess(command, args.map(arg => arg === '{input}' ? file : arg), { signal, timeout: 120000, maxOutput: 128 * 1024 });
    return new TextDecoder('utf-8', { fatal: true }).decode(result).trim() || null;
  } catch { return null; }
}
export async function normalizeVideo(file, output, config = {}, signal) {
  const info = await probeMedia(file, config, signal);
  if (!info.video) throw new MediaProcessError('MISSING_VIDEO');
  await runMediaProcess(executable('ffmpeg', config), ['-nostdin', '-v', 'error', '-y', ...LOCAL_INPUT, '-i', file,
    '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2',
    '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', '-fs', '33554432', output], { signal, timeout: 180000 });
  fs.chmodSync(output, 0o600);
  const actual = await probeMedia(output, config, signal);
  if (actual.duration + 0.5 < info.duration || fs.statSync(output).size >= 33554432) throw new MediaProcessError('VIDEO_OUTPUT_TOO_LARGE', '视频压缩后仍过大，请缩短后重发。');
  return actual;
}
