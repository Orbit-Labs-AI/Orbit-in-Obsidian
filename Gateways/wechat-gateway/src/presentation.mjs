export { replyChunks, wechatText } from './text-layout.mjs';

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
