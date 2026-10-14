import { Type } from '@earendil-works/pi-ai';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { stageMedia } from './outbound-media.mjs';
import { MAX_OUTPUT_COUNT } from './media-types.mjs';

export default function wechatMedia(pi: ExtensionAPI) {
  pi.registerFlag('wechat-media-dir', { type: 'string' });
  pi.registerFlag('wechat-media-config', { type: 'string', default: '{}' });
  let count = 0;
  // Serialize staging to cap both resource use and the number of attachments.
  let tail: Promise<unknown> = Promise.resolve();
  pi.registerTool({
    name: 'wechat_send_media', label: '发送微信附件',
    description: `将本地图片、视频、语音或任意文件作为本轮微信回复附件发送给当前用户。请在用户需要图片/视频/文件时调用，而不是只回复本地路径。文件会复制到持久队列，本轮结束后发送；成功仅表示准备完成，尚未确认微信送达。每轮最多 ${MAX_OUTPUT_COUNT} 个。auto 自动识别图片/视频，其余按文件；voice 将音频转为最长 60 秒的微信语音。不能发送认证信息或私有会话。`,
    parameters: Type.Object({
      path: Type.String({ description: '需要发送的本地文件绝对路径；URL 请先用现有工具下载。' }),
      kind: Type.Optional(Type.Union(['auto', 'image', 'video', 'voice', 'file'].map(value => Type.Literal(value)))),
      name: Type.Optional(Type.String({ description: '展示文件名' })),
      caption: Type.Optional(Type.String({ description: '可选简短说明，不写任务编号或技术状态。' })),
    }),
    async execute(_id, params, signal) {
      const work = tail.then(async () => {
        if (count >= MAX_OUTPUT_COUNT) throw new Error(`每轮最多发送 ${MAX_OUTPUT_COUNT} 个附件。`);
        const root = pi.getFlag('wechat-media-dir');
        if (typeof root !== 'string' || !root) throw new Error('附件通道未配置。');
        const media = await stageMedia(params.path, params, root, JSON.parse(String(pi.getFlag('wechat-media-config') || '{}')), signal);
        count++;
        pi.appendEntry('wechat_media', media);
        return { content: [{ type: 'text' as const, text: `已准备附件：${media.name}。本轮结束后由网关发送，请勿声称已确认送达。` }],
          details: { name: media.name, kind: media.kind, queued: true } };
      });
      tail = work.catch(() => undefined);
      return work;
    },
  });
}
