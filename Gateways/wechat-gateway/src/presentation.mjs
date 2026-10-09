import { chunkText } from './util.mjs';

export const statusName = value => ({ queued: '等待中', running: '进行中', cancel_requested: '正在停止',
  done: '已完成', failed: '未完成', cancelled: '已停止', interrupted: '已中断', merged: '已合并',
  open: '可继续', paused: '已暂停', received: '已收到', control: '管理消息' })[value] || '暂无';
export function shortText(value, length = 30) {
  const chars = [...String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()];
  return chars.slice(0, length).join('') + (chars.length > length ? '…' : '');
}
export const taskCode = task => `T${task.display_no}`;
export const taskLabel = task => taskCode(task);
export const cronCode = plan => `P${plan.display_no}`;
export const cronLabel = plan => `计划 ${cronCode(plan)}｜${shortText(plan.prompt, 30)}`;
export function taskTitle(text) {
  return shortText(String(text || '').split('\n')[0].replace(/^#+\s*/, ''), 30) || '图片或附件分析';
}
export function toolLabel(name) {
  if (!name) return '等待模型';
  const known = { read: '阅读文件', grep: '搜索文件内容', find: '查找文件', ls: '浏览目录',
    bash: '执行命令', powershell: '执行命令', edit: '修改文件', write: '写入文件',
    codemode: '组合调用工具', tool_search: '查找可用工具', list_mcp_resources: '查看资料来源',
    list_mcp_resource_templates: '查看资料目录', read_mcp_resource: '阅读资料' };
  if (known[name]) return known[name];
  if (/search|research|agent_run/.test(name)) return '联网搜索 / 研究';
  if (/fetch|extract|crawl|map/.test(name)) return '读取网页资料';
  return `使用工具：${shortText(name.replace(/^mcp__[^_]+__/, '').replaceAll('_', ' '), 32)}`;
}

// Plain-text WeChat has no Markdown renderer. Preserve code and URLs, but turn
// common prose markup/tables into narrow, scan-friendly text.
export function wechatText(value) {
  let fenced = false, headers = null;
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n'), output = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; output.push(''); continue; }
    if (fenced) { output.push(line); continue; }
    if (/^\s*\|?\s*:?-{3,}:?\s*\|/.test(lines[i + 1] || '') && line.includes('|')) {
      headers = line.replace(/^\s*\||\|\s*$/g, '').split(/(?<!\\)\|/).map(s => s.trim()); i++; continue;
    }
    if (headers && line.includes('|')) {
      const cells = line.replace(/^\s*\||\|\s*$/g, '').split(/(?<!\\)\|/).map(s => s.trim());
      line = cells.map((cell, n) => `${headers[n] || n + 1}：${cell}`).join('；');
      line = `• ${line}`;
    } else headers = null;
    line = line.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/^\s*[-*+]\s+/, '• ')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1')
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s]+)\)/g, '$1：$2');
    output.push(line);
  }
  // Trim framing blank lines only, never code indentation or blank lines
  // inside literals. Presentation must not change copyable code semantics.
  return output.join('\n').replace(/^\n+|\n+$/g, '');
}

export function replyChunks(text, { heading = '', maxBytes = 2800 } = {}) {
  const formatted = wechatText(text);
  const limited = [...formatted];
  const body = limited.length > 48000 ? limited.slice(0, 48000).join('') + '\n\n（微信显示已截短，完整结果保存在本机会话中。）' : formatted;
  // Reserve bytes for repeated task identity and the part counter.
  const budget = maxBytes - Buffer.byteLength(heading) - 80;
  const pieces = chunkText(body || '没有可显示的文字。', Math.max(100, budget));
  return pieces.map((piece, index) => {
    const label = [heading, pieces.length > 1 ? `${index + 1}/${pieces.length}` : ''].filter(Boolean).join(' · ');
    if (pieces.length === 1 && heading && piece.startsWith(`任务 ${heading} `)) return piece;
    return label ? `${label}\n\n${piece}` : piece;
  });
}
