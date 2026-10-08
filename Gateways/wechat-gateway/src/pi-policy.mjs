// Loaded explicitly by the gateway, alongside the user's normal Pi extensions.
// Extensions themselves are trusted local code, not a sandbox boundary.
const READ_TOOLS = new Set(['read', 'grep', 'find', 'ls', 'tool_search', 'codemode',
  'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']);
const WRITE_TOOLS = new Set(['bash', 'powershell', 'edit', 'write']);
const WEB_TOOLS = new Set([
  'mcp__exa__web_search_exa', 'mcp__exa__web_search_advanced_exa', 'mcp__exa__web_fetch_exa', 'mcp__exa__agent_run',
  'mcp__tavily__tavily_search', 'mcp__tavily__tavily_extract', 'mcp__tavily__tavily_crawl', 'mcp__tavily__tavily_map', 'mcp__tavily__tavily_research',
]);
export function readToolAllowed(tool, extra = []) {
  if (!tool || WRITE_TOOLS.has(tool.name)) return false;
  return READ_TOOLS.has(tool.name) || WEB_TOOLS.has(tool.name) || extra.includes(tool.name)
    || (tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true);
}
export default function wechatPolicy(pi) {
  pi.registerFlag('wechat-task-mode', { type: 'string', default: 'read' });
  pi.registerFlag('wechat-model-source', { type: 'string', default: 'pi' });
  pi.registerFlag('wechat-read-only-tools', { type: 'string', default: '[]' });
  let failed = false, extras = [];
  const readOnly = () => pi.getFlag('wechat-task-mode') !== 'write';
  pi.on('session_start', async (_event, ctx) => {
    try {
      extras = JSON.parse(pi.getFlag('wechat-read-only-tools') || '[]');
      if (!Array.isArray(extras) || extras.some(name => typeof name !== 'string')) throw new Error('Invalid read tool policy');
      if (pi.getFlag('wechat-model-source') === 'pi') {
        // Pi resolves project trust and merges settings itself. Apply current
        // defaults even when opening an older gateway session, never save them.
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
  // Fail closed rather than silently running with a stale model/policy.
  pi.on('input', () => failed ? { action: 'handled' } : undefined);
  pi.on('before_agent_start', (_event, ctx) => {
    if (readOnly()) {
      const tools = new Map(pi.getAllTools().map(tool => [tool.name, tool]));
      pi.setActiveTools(pi.getActiveTools().filter(name => readToolAllowed(tools.get(name), extras)));
    }
    pi.appendEntry('wechat_runtime', { model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : '',
      thinking: pi.getThinkingLevel(), tools: pi.getActiveTools(), readOnly: readOnly(), projectTrusted: ctx.isProjectTrusted() });
  });
  pi.on('tool_call', event => {
    if (failed || (readOnly() && !readToolAllowed(pi.getAllTools().find(tool => tool.name === event.toolName), extras))) {
      return { block: true, reason: '微信本轮是只读分析：此工具未获只读授权。可使用已配置的联网搜索/阅读工具；需要执行或修改时，请用户在任务空闲后切换 write 模式并明确请求。' };
    }
  });
}
