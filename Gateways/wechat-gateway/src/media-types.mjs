import path from 'node:path';
export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
export const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']);
export const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.m4a', '.aac', '.ogg', '.flac', '.amr', '.silk']);
export const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv', '.tsv', '.json', '.log', '.yaml', '.yml', '.js', '.ts', '.py', '.html', '.css']);
export const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_OUTPUT_COUNT = 8;
export function mediaKind(name) {
  const extension = path.extname(name).toLowerCase();
  return IMAGE_EXTENSIONS.has(extension) ? 'image' : VIDEO_EXTENSIONS.has(extension) ? 'video' : AUDIO_EXTENSIONS.has(extension) ? 'audio' : TEXT_EXTENSIONS.has(extension) ? 'text' : 'file';
}
export function safeName(name, fallback = '附件') {
  return path.basename(String(name || '').replaceAll('\\', '/')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 150) || fallback;
}
