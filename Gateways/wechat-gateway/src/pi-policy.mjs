// Gateway-local runtime setup. Tool availability comes from Pi itself; no
// gateway read/write allowlist or permission-mode filtering is applied.
export default function wechatRuntime(pi) {
  pi.registerFlag('wechat-model-source', { type: 'string', default: 'pi' });
  // Accept legacy launcher arguments during rolling upgrades; deliberately inert.
  pi.registerFlag('wechat-task-mode', { type: 'string', default: 'full' });
  pi.registerFlag('wechat-read-only-tools', { type: 'string', default: '[]' });
  let failed = false;
  pi.on('session_start', async (_event, ctx) => {
    try {
      if (pi.getFlag('wechat-model-source') === 'pi') {
        const settings = pi.getSettings();
        if (settings.defaultProvider && settings.defaultModel) {
          const model = ctx.modelRegistry.find(settings.defaultProvider, settings.defaultModel);
          if (!model || !(await pi.setModel(model))) throw new Error('Configured model unavailable');
        }
        const modelKey = `${settings.defaultProvider || ctx.model?.provider}/${settings.defaultModel || ctx.model?.id}`;
        pi.setThinkingLevel(settings.modelThinkingLevels?.[modelKey] || settings.defaultThinkingLevel || 'medium');
      }
    } catch { failed = true; }
  });
  pi.on('input', () => failed ? { action: 'handled' } : undefined);
  pi.on('before_agent_start', (_event, ctx) => {
    pi.appendEntry('wechat_runtime', { model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : '',
      thinking: pi.getThinkingLevel(), tools: pi.getActiveTools(), projectTrusted: ctx.isProjectTrusted() });
  });
  pi.on('tool_call', () => failed ? { block: true, reason: 'Pi 配置加载失败，请检查本机配置后重试。' } : undefined);
}
