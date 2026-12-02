import { expect, mock, test } from 'claude-code/testing'
import { applySettings, DEFAULTS } from '../hooks/settings.js'

// 2.1.292's test kit does not implement $.session.append. Native transcript
// appends, prompt replacement and resume isolation are tested with the real
// binary + local HTTP fixture in ../../test/claude-integration.test.mjs.
// `rows` is the journal's linked rows, the first `rowsFailures` asks for them
// failing; `surfaceIds` the transcript's ids for rows (absent: not stored yet),
// `storedAfter` how many asks miss them first.
type SurfaceIds = Record<string, { ids: string[]; text?: string }>
function setup(on, options: { workerThrows?: boolean; failure?: boolean; truncated?: boolean; malformed?: boolean; nonzero?: boolean; unknown?: boolean; noPersist?: boolean; native?: boolean; toastThrows?: boolean; noModel?: boolean; translated?: boolean; inputTranslated?: boolean; beforeConfig?: (request: { sessionId: string; modes: Record<string, boolean> }) => Promise<void>; configFailureOnce?: boolean; storeFailureOnce?: boolean; rows?: object[]; rowsFailures?: number; surfaceIds?: SurfaceIds; storedAfter?: number; surfaces?: string[]; registerDeny?: string; fallbacks?: number } = {}) {
  const clock = mock.clock(on)
  // Detached output starts on a zero-delay dispatch; keep longer display timers
  // on the deterministic clock, but let immediate callbacks settle naturally.
  on('clock.after', { ms: 0 }, () => ({ value: undefined }))
  const calls = [], entered = [], reads = [], registered = [], opened = [], statuses = [], logs = [], store = new Map()
  let id = 'session-a', model = 'claude-opus-5-5'
  let configFailed = false, storeFailed = false, idAsks = 0, rowAsks = 0, finishes = 0
  on('session.id', () => ({ value: id }))
  on('session.surfaces', () => ({ value: options.surfaces ?? [] }))
  on('session.model', () => { reads.push('model'); return options.noModel ? { deny: 'model unavailable' } : { value: model } })
  on('env.get', (_, e) => { reads.push('env'); return { value: e.name === 'HOME' ? '/test-home' : options.noPersist ? '1' : '0' } })
  on('store.get', (_, e) => { reads.push('store'); return { value: store.get(e.key) } })
  on('store.set', (_, e) => {
    if (options.storeFailureOnce && !storeFailed) { storeFailed = true; return { deny: 'fixture store failure' } }
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('ui.status', (_, e) => { statuses.push(e.text); return { value: undefined } })
  on('ui.toast', () => options.toastThrows ? { deny: 'UI unavailable' } : { value: undefined })
  on('ui.log', (_, e) => { logs.push(e); return { value: undefined } })
  on('command.register', (_, e) => { registered.push(e.name); return options.registerDeny ? { deny: options.registerDeny } : { value: { command: e.name } } })
  on('ui.open', (_, e) => { opened.push(e); return { value: { isPlaced: true } } })
  on('ui.close', () => ({ value: undefined }))
  on('session.start', () => ({ cwd: '/work' }))
  on('classic.SessionStart', () => ({}))
  const prompts = [] // the text each prompt row was drawn with, beneath the mod
  on('ui.render', (_, e) => {
    if (e.component === 'UserMessage') prompts.push(e.props.text)
    return { type: 'Text', props: {}, children: [e.component === 'PromptHint' ? `${e.props.hint}${e.props.tail ?? ''}` : 'Existing band'] }
  })
  const processRequest = async (_, e) => {
    const req = JSON.parse(e.init.stdin)
    calls.push(req)
    if (req.operation === 'config') {
      await options.beforeConfig?.(req)
      if (options.configFailureOnce && !configFailed) { configFailed = true; return { deny: 'fixture config failure' } }
    }
    if (options.workerThrows && req.operation === 'input') return { deny: 'worker broke' }
    const config = applySettings(DEFAULTS, req.modes)
    const result = req.operation === 'config' ? { status: 'config', config, persistent: !options.noPersist }
      : options.native && ['input', 'output'].includes(req.operation) ? { status: 'prepared', request: { model: config.claudeModel || req.model, prompt: 'masked source', system: 'isolated rules', effort: config.thinkingLevel, timeoutMs: 5000, maxTokens: 32000 }, continuation: { fixture: true } }
      // `fallbacks`: how many finishes ask again, on another model, before one translates.
      : options.fallbacks !== undefined && req.operation === 'finish' ? (++finishes <= options.fallbacks
        ? { status: 'prepared', request: { model: 'sonnet', prompt: 'masked source', system: 'isolated rules', effort: config.thinkingLevel, maxTokens: 32000 }, continuation: { fixture: finishes } }
        : { status: 'translated', text: ENGLISH, data: { direction: 'input', sessionId: req.sessionId, original: '请检查', translated: ENGLISH, requestId: INPUT_TRACE } })
      : options.failure || req.operation === 'finish' ? { status: 'failed', error: 'offline' }
      : options.unknown ? { status: 'unexpected' }
      : options.translated && req.operation === 'output' ? { status: 'translated', text: TRANSLATED, data: { direction: 'output', sessionId: req.sessionId, turnId: req.turnId, original: req.text, translated: TRANSLATED, requestId: 'trace-1' } }
      : options.inputTranslated && req.operation === 'input' ? { status: 'translated', text: ENGLISH, data: { direction: 'input', sessionId: req.sessionId, original: req.text, translated: ENGLISH, requestId: INPUT_TRACE } }
      : req.operation === 'link' ? { status: 'linked', persisted: true }
      : req.operation === 'rows' ? (++rowAsks > (options.rowsFailures ?? 0) ? { status: 'rows', rows: options.rows ?? [] } : { status: 'failed', error: 'fixture rows failure' })
      : req.operation === 'ids' ? (() => {
        const stored = ++idAsks > (options.storedAfter ?? 0) ? options.surfaceIds ?? {} : {}
        return { status: 'ids', rows: req.rows.filter((row) => stored[row]).map((row) => ({ row, ...stored[row] })), missing: req.rows.filter((row) => !stored[row]) }
      })()
      : { status: 'skipped', text: req.text }
    return { value: { exitCode: options.failure || options.nonzero ? 1 : 0, stdout: options.malformed ? '{broken' : JSON.stringify(result), stderr: '', isStdoutTruncated: !!options.truncated, isStderrTruncated: false } }
  }
  on('process.run', processRequest)
  on('process.spawn', async function* ($, e) {
    const result = await processRequest($, { init: { stdin: e.input } })
    if (result.deny) throw new Error(result.deny)
    if (result.value.isStdoutTruncated) throw new Error('fixture truncated worker')
    yield { stream: 'stdout' as const, text: result.value.stdout }
    return { value: { code: result.value.exitCode, signal: null } }
  })
  on('prompt.submit', (_, e) => { entered.push(e); return { text: e.text } })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  return { clock, calls, entered, reads, registered, opened, statuses, logs, store, prompts, switchSession: (next = 'session-b') => { id = next }, switchModel: (next: string) => { model = next } }
}
const prompt = { text: '请检查', wait: false, origin: { kind: 'composer' } } as const
// /translator as the person runs it on the main screen; the engine stamps origin and presentation.
const translatorCommand = (args: string) => ({ command: 'translator', args, origin: prompt.origin, presentation: { isFullscreen: false, columns: 100 } })
const TRANSLATED = '保留这个回答。'
const ENGLISH = 'Please check.'
const INPUT_TRACE = '7d4f8f8e-2f0c-4a3e-9d7a-0d6f7c1b2a90'
const finish = { turnId: 'final-turn', reason: 'answer', answer: 'Keep this answer.', durationMs: 1, isAborted: false } as const
const reply = ($, text: string, extra: { requestId?: string; isSummary?: true } = {}) => $.ui.mount({ plugin: 'translator', surface: 'terminal',
  component: 'AssistantMessage', requestId: extra.requestId, props: { text, isFirstOfReply: true, ...(extra.isSummary && { isSummary: true }) }, viewport: { columns: 100, rows: 30 } })
// The desktop app draws rows from its own copy, under ids of its own (see register.js).
const appReply = ($, requestId: string, text: string) => $.ui.mount({ plugin: 'translator', surface: 'desktop',
  component: 'AssistantMessage', requestId, props: { text, isFirstOfReply: true }, viewport: { columns: 100, rows: 30 } })
const appPrompt = ($, requestId: string, text: string) => $.ui.mount({ plugin: 'translator', surface: 'desktop',
  component: 'UserMessage', requestId, props: { text, origin: { kind: 'sdk' }, isExpanded: true }, viewport: { columns: 100, rows: 30 } })

for (const options of [{ workerThrows: true }, { failure: true }, { truncated: true }, { malformed: true }, { nonzero: true }, { unknown: true }]) {
  test('failure blocks before next: ' + JSON.stringify(options), async ($, on) => {
    const h = setup(on, options)
    const result = await $.prompt.submit(prompt)
    expect(result.drop).toContain('Prompt NOT sent')
    expect(h.entered).toEqual([])
  })
}

test('English and other plugin prompts bypass; input off sends exactly the original', async ($, on) => {
  const h = setup(on)
  await $.prompt.submit({ ...prompt, text: 'English only' })
  await $.prompt.submit({ ...prompt, origin: { kind: 'plugin', name: 'other' } })
  expect(h.calls.length).toBe(0)
  await $.command.run(translatorCommand('input off'))
  const r = await $.prompt.submit(prompt)
  expect(r.text).toBe('请检查')
})

test('independent modes are keyed by the active session, including after clear/resume', async ($, on) => {
  const h = setup(on)
  await $.command.run(translatorCommand('instruction on'))
  await $.command.run(translatorCommand('output on'))
  await $.command.run(translatorCommand('input off'))
  expect(h.store.get('modes:session-a')).toEqual({ appendLanguageInstruction: true, outputEnabled: true, enabled: false })
  h.switchSession()
  const next = await $.command.run(translatorCommand('status'))
  expect(next.text).toContain('Input ON')
  expect(next.text).toContain('Output OFF')
})

test('child reports translate for display without changing turn.complete; interrupted turns stay untouched', async ($, on) => {
  const h = setup(on, { translated: true })
  const finish = { turnId: 'turn', reason: 'answer', answer: 'Finished.', durationMs: 1, isAborted: false } as const
  await $.command.run(translatorCommand('output on'))
  const out = await $.turn.complete({ ...finish, agentId: 'child' })
  expect(out.text).toBe('Finished.')
  await $.turn.complete({ ...finish, turnId: 'aborted', agentId: 'child', isAborted: true, reason: 'aborted' })
  await $.turn.complete({ ...finish, isAborted: true, reason: 'aborted' })
  const calls = h.calls.filter((call) => call.operation === 'output')
  expect(calls.length).toBe(1)
  expect(calls[0].display).toEqual({ kind: 'agent', id: 'child' })
})

for (const tool of ['AskUserQuestion', 'ExitPlanMode']) test('visible answer with ' + tool + ' retains chunks, result and choice arguments', async ($, on) => {
  const h = setup(on, { translated: true })
  const uses = [{ id: 'toolu_selection', name: tool, input: { untouched: true } }]
  on('turn.step', async function* (_, e) {
    yield { kind: 'text', index: 0, text: 'Choose a next step.' }
    return { turnId: e.turnId, index: e.index, answer: 'Choose a next step.', toolUses: uses, stopReason: 'tool_use', usage: null }
  })
  await $.command.run(translatorCommand('output on'))
  const stream = $.turn.step({ turnId: 'selection', index: 0, model: 'claude-test', messageCount: 1 })
  let chunk = await stream.next()
  expect('text' in chunk.value && chunk.value.text).toBe('Choose a next step.')
  while (!chunk.done) chunk = await stream.next()
  expect(chunk.value.toolUses).toEqual(uses)
  await $.turn.complete({ ...finish, turnId: 'selection', answer: 'Choose a next step.' })
  expect(h.calls.filter((call) => call.operation === 'output').length).toBe(1)
})

test('agent.spawn changes only task prose and preserves the spawned child result', async ($, on) => {
  const h = setup(on, { inputTranslated: true })
  const entered = []
  on('agent.spawn', (_, e) => { entered.push(e); return { agentId: 'child', model: 'sonnet' } })
  const event = { tool_use_id: 'toolu_child', prompt: '请检查', description: 'task', subagentType: 'Explore', parentModel: 'sonnet',
    provider: { plugin: 'engine', tier: 'core' }, background: true, fork: false, permissionMode: 'plan' } as const
  const out = await $.agent.spawn(event)
  expect(out).toEqual({ agentId: 'child', model: 'sonnet' })
  expect(entered[0].prompt).toBe(ENGLISH)
  expect(entered[0].background).toBe(true)
  expect(entered[0].permissionMode).toBe('plan')
  expect(h.calls.filter((call) => call.operation === 'input').length).toBe(1)
})

test('entirely Chinese prose bypasses the worker and metadata reads even with output enabled', async ($, on) => {
  const h = setup(on, { translated: true })
  await $.command.run(translatorCommand('output on'))
  h.calls.length = 0
  h.reads.length = 0
  const texts = ['已经是中文。', '  已完成，PR #3 已合并。\r\n', '已读取 `src/组件.ts`.', '汉字扩展：\u{20000}',
    '已完成：[查看 Markdown](./接口指南.md)，附 Mermaid 源文件及 SVG、PNG 图表。',
    '已保存到 iCloud Downloads；Token 用量未增加。']
  for (const [index, text] of texts.entries()) {
    const event = { ...finish, turnId: `chinese-${index}`, answer: text }
    expect((await $.turn.complete(event)).text).toBe(text)
    expect((await $.turn.complete(event)).text).toBe(text)
  }
  expect(h.calls).toEqual([])
  expect(h.reads).toEqual([])
  await $.turn.complete({ ...finish, turnId: 'english-after-bypass' })
  expect(h.calls.filter(r => r.operation === 'output').length).toBe(1)
  // One English prose word makes an otherwise Chinese answer mixed: it is translated.
  await $.turn.complete({ ...finish, turnId: 'mixed-after-bypass', answer: '已完成 API checks。' })
  expect(h.calls.filter(r => r.operation === 'output').map(r => r.text)).toEqual(['Keep this answer.', '已完成 API checks。'])
})

test('literal-only filenames, paths and identifiers bypass both directions with zero worker or model calls', async ($, on) => {
  const h = setup(on, { translated: true })
  let completions = 0
  on('model.complete', () => { completions++; throw new Error('Literal-only text must never reach a model') })
  await $.command.run(translatorCommand('output on'))
  h.calls.length = 0
  h.reads.length = 0
  const texts = ['报告.md', 'src/组件.ts', './资料/说明.md 报告.md', String.raw`C:\资料\报告.docx`, '用户表_v2 LABEL=中文', '`English 中文`']
  for (const [index, text] of texts.entries()) {
    expect((await $.prompt.submit({ ...prompt, text })).text).toBe(text)
    expect((await $.turn.complete({ ...finish, turnId: `literal-only-${index}`, answer: text })).text).toBe(text)
  }
  expect(h.calls).toEqual([])
  expect(h.reads).toEqual([])
  expect(completions).toBe(0)
})

test('literal Han bypasses input locally but does not suppress English output translation', async ($, on) => {
  const h = setup(on, { translated: true })
  const texts = ['Read 报告.md', 'Read src/组件.ts', 'Read `echo 中文`', 'Read [guide](./资料/说明.md "中文标题")',
    'Read [[项目/计划#目标|计划]]', 'Read "C:\\资料\\年度 报告.md"', 'Read [Markdown](./资料/说明.md) and render Mermaid.']
  for (const text of texts) expect((await $.prompt.submit({ ...prompt, text })).text).toBe(text)
  expect(h.calls).toEqual([])
  expect(h.reads).toEqual([])
  for (const [index, answer] of texts.entries()) {
    expect((await $.turn.complete({ ...finish, turnId: `literal-${index}`, answer })).text).toBe(answer)
  }
  expect(h.calls.filter(r => r.operation === 'output').map(r => r.text)).toEqual(texts)
})

test('an entirely Chinese step skips once even when turn.complete only carries its Latin last row', async ($, on) => {
  const h = setup(on, { translated: true })
  let answer = ''
  // The host runs turn.step handlers as async generators; this stub only returns its result.
  // oxlint-disable-next-line require-yield
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null }
  })
  for (const lastRow of ['OK', 'Mermaid', 'Token']) {
    answer = `已完成，PR #3 已合并，附 Markdown 文档。\n${lastRow}`
    const turnId = `mixed-rows-${lastRow}`
    for (let retry = 0; retry < 2; retry++) {
      const stream = $.turn.step({ turnId, index: 0, model: 'claude-opus-5-5', messageCount: 1 })
      let step = await stream.next()
      while (!step.done) step = await stream.next()
      expect(step.value).toMatchObject({ answer, stopReason: 'end_turn' })
    }
    expect((await $.turn.complete({ ...finish, turnId, answer: lastRow })).text).toBe(lastRow)
  }
  expect(h.calls).toEqual([])
  expect(h.reads).toEqual([])
})

test('band keyboard buttons toggle without a model call or editing the prompt', async ($, on) => {
  const h = setup(on)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'translator', component: 'AbovePrompt', surface: 'terminal',
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 115, scroll: { offset: 0, bodyRows: 10 }, view: {} }, viewport: { columns: 120, rows: 40 } })
  await ui.press({ key: 'translation-input' })
  expect(h.store.get('modes:session-a').enabled).toBe(false)
  await ui.press({ key: 'translation-output' })
  expect(h.store.get('modes:session-a').outputEnabled).toBe(true)
  await ui.press({ key: 'translation-instruction' })
  expect(h.store.get('modes:session-a').appendLanguageInstruction).toBe(true)
  expect(h.entered.length).toBe(0)
  // No hotkeys: a digit typed into an empty prompt box would press them.
  for (const key of ['translation-input', 'translation-instruction', 'translation-output']) expect((await ui.find({ key })).props.hotkey).toBeUndefined()
  await ui.unmount()
})

test('status and invalid command arguments never mutate modes or start a model turn', async ($, on) => {
  const h = setup(on)
  await $.command.run(translatorCommand('input status'))
  const invalid = await $.command.run(translatorCommand('output invalid'))
  expect(invalid.text).toContain('Use on, off')
  expect(h.store.size).toBe(0)
  expect(h.entered.length).toBe(0)
})

test('no-persistence modes remain in memory and do not leak to a new session', async ($, on) => {
  const h = setup(on, { noPersist: true })
  await $.command.run(translatorCommand('input off'))
  expect((await $.command.run(translatorCommand('status'))).text).toContain('Input OFF')
  expect(h.store.size).toBe(0)
  h.switchSession()
  expect((await $.command.run(translatorCommand('status'))).text).toContain('Input ON')
})

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

for (const noPersist of [false, true]) test(`overlapping independent controls commit in order (memory=${noPersist})`, async ($, on) => {
  const started = deferred(), releaseFirst = deferred(), releaseSecond = deferred()
  let emptyReads = 0
  const h = setup(on, { noPersist, beforeConfig: async (request) => {
    if (Object.keys(request.modes).length) return
    if (++emptyReads === 1) { started.resolve(); await releaseFirst.promise }
    else await releaseSecond.promise
  } })
  const first = $.command.run(translatorCommand('input off'))
  await started.promise
  const second = $.command.run(translatorCommand('output on'))
  await h.clock.settle()
  releaseFirst.resolve()
  await first
  releaseSecond.resolve()
  await second
  const status = await $.command.run(translatorCommand('status'))
  expect(status.text).toContain('Input OFF')
  expect(status.text).toContain('Output ON')
  expect(emptyReads).toBe(1)
  expect(h.store.get('modes:session-a')).toEqual(noPersist ? undefined : { enabled: false, outputEnabled: true })
  expect(h.entered).toEqual([])
})

for (const noPersist of [false, true]) test(`switching sessions cancels old controls without blocking the new session (memory=${noPersist})`, async ($, on) => {
  const started = deferred(), release = deferred()
  let held = false
  const h = setup(on, { noPersist, beforeConfig: async (request) => {
    if (request.sessionId === 'session-a' && !held) { held = true; started.resolve(); await release.promise }
  } })
  const first = $.command.run(translatorCommand('input off'))
  await started.promise
  const queued = $.command.run(translatorCommand('output on'))
  await h.clock.settle()
  h.switchSession()
  const next = await $.command.run(translatorCommand('instruction on'))
  expect(next.text).toContain('Input ON')
  expect(next.text).toContain('Instruction ON')
  expect(next.text).toContain('Output OFF')
  release.resolve()
  for (const result of await Promise.all([first, queued])) expect(result.text).toContain('session changed')
  h.switchSession('session-a')
  const original = await $.command.run(translatorCommand('status'))
  expect(original.text).toContain('Input ON')
  expect(original.text).toContain('Instruction OFF')
  expect(original.text).toContain('Output OFF')
  expect(h.store.has('modes:session-a')).toBe(false)
  if (noPersist) expect(h.reads.includes('store')).toBe(false)
})

for (const failure of [{ configFailureOnce: true }, { configFailureOnce: true, noPersist: true }, { storeFailureOnce: true }]) {
  test('a rejected control does not poison queued updates: ' + JSON.stringify(failure), async ($, on) => {
    const started = deferred(), release = deferred()
    let held = false
    const h = setup(on, { ...failure, beforeConfig: async () => {
      if (!held) { held = true; started.resolve(); await release.promise }
    } })
    // Beneath the mod, the engine's own run of /translator (SKILL.md's text for the model).
    on('command.run', () => ({ text: 'Fixture: skill text sent to the model.' }))
    const first = $.command.run(translatorCommand('input off'))
    await started.promise
    const second = $.command.run(translatorCommand('output on'))
    await h.clock.settle()
    release.resolve()
    expect((await first).text).toMatch(/^Translator: settings unavailable \(.+\)\.$/)
    const result = await second
    expect(result.text).toContain('Input ON')
    expect(result.text).toContain('Output ON')
    expect(h.entered).toEqual([])
    expect(h.store.get('modes:session-a')).toEqual(failure.noPersist ? undefined : { outputEnabled: true })
  })
}

test('failed output and unavailable UI retain the answer and do not retry the same turn', async ($, on) => {
  const h = setup(on, { failure: true, toastThrows: true })
  expect((await $.turn.complete(finish)).text).toBe('Keep this answer.')
  expect((await $.turn.complete(finish)).text).toBe('Keep this answer.')
  expect(h.calls.filter(r => r.operation === 'output').length).toBe(1)
  expect(h.calls.find(r => r.operation === 'output').model).toBe('claude-opus-5-5')
})

test('the worker receives the current session model on every request, following /model', async ($, on) => {
  const h = setup(on)
  await $.prompt.submit(prompt)
  h.switchModel('claude-sonnet-5-5')
  await $.prompt.submit(prompt)
  expect(h.calls.filter(r => r.operation === 'input').map(r => r.model)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5'])
})

test('an unavailable session model is left to the worker, which fails closed', async ($, on) => {
  const h = setup(on, { noModel: true })
  await $.prompt.submit(prompt)
  expect(h.calls.length).toBe(1)
  expect(h.calls[0].model).toBe(null)
})

test('native completion uses the isolated model API and failures still block input', async ($, on) => {
  const h = setup(on, { native: true })
  const requests = []
  on('model.complete', (_, e) => {
    requests.push(e)
    return { value: { isAnswered: false, reason: 'api-error', status: 503, error: 'server_error', usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  const result = await $.prompt.submit(prompt)
  expect(result.drop).toContain('Prompt NOT sent')
  expect(h.entered).toEqual([])
  expect(requests.length).toBe(1)
  expect(h.calls[0].model).toBe('claude-opus-5-5')
  expect(requests[0].model).toBe('claude-opus-5-5')
  expect(requests[0].effort).toBe('medium')
  expect(requests[0].prompt).toBe('masked source')
  expect(requests[0].system).toBe('isolated rules')
  expect(h.calls.map(r => r.operation)).toEqual(['input', 'finish'])
})

for (const lowerCap of [false, true]) test(`local native validation is not an API retry; cap correction is bounded (${lowerCap})`, async ($, on) => {
  const h = setup(on, { native: true })
  const requests = []
  on('model.complete', (_, e) => {
    requests.push(e)
    return { deny: lowerCap ? `can produce in one reply (${requests.length === 1 ? 4096 : 1024})` : 'model not allowed' }
  })
  const result = await $.prompt.submit(prompt)
  expect(result.drop).toContain('Prompt NOT sent')
  expect(requests.map(r => r.maxTokens)).toEqual(lowerCap ? [32000, 4096] : [32000])
  const response = h.calls.find(r => r.operation === 'finish').responses[0]
  expect(response.reason).toBe('local-error')
  expect(response.attempts).toBe(lowerCap ? 2 : 1)
  expect(h.entered).toEqual([])
})

// The worker asks again once, on another model, for a reply cut short; a third
// request (the fixture's second ask) is refused and the prompt is not sent.
for (const fallbacks of [1, 2]) test(`a native reply cut short is asked once more of the fallback model, never a third time (${fallbacks} asks)`, async ($, on) => {
  const h = setup(on, { native: true, fallbacks })
  const requests = []
  on('model.complete', (_, e) => {
    requests.push(e)
    return { value: { isAnswered: true, text: 'Please che', usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  const result = await $.prompt.submit(prompt)
  expect(requests.map(r => r.model)).toEqual(['claude-opus-5-5', 'sonnet'])
  expect(h.calls.map(r => r.operation)).toEqual(['input', 'finish', 'finish'])
  if (fallbacks === 1) {
    // The typed text enters, so the prompt history keeps it; its stored row is the English.
    expect(result.text).toBe('请检查')
    expect(h.entered.map(e => e.text)).toEqual(['请检查'])
  } else {
    expect(result.drop).toContain('Prompt NOT sent')
    expect(h.entered).toEqual([])
  }
})

test('reply rendering ignores legacy text keys, including another answer sharing its last row', async ($, on) => {
  setup(on)
  let published = false
  const reads = []
  // Model state left by an older mod: the unsafe last-row text key must never
  // be used. The real-host fixture covers publishing by actual provider UUID.
  on('state.get', (_, e) => {
    reads.push(e.id)
    return { value: { value: e.id.startsWith('text:') || (published && e.id === 'row:b-last') ? { translated: TRANSLATED } : undefined, version: 1 } }
  })
  const answer = await reply($, 'Done.', { requestId: 'b-last' })
  const other = await reply($, 'Done.', { requestId: 'a-last' })
  expect(await answer.find({ type: 'Markdown' })).toBeUndefined()
  published = true
  await answer.redraw()
  await other.redraw()
  expect((await answer.find({ type: 'Markdown' }))?.props.text).toBe(TRANSLATED)
  expect(await answer.find({ text: 'Existing band' })).toBeDefined()
  expect(await answer.find({ text: 'Translator · Output · display only' })).toBeDefined()
  expect(await other.find({ type: 'Markdown' })).toBeUndefined()
  expect(reads.every((id) => id.startsWith('row:'))).toBe(true)
  await answer.unmount()
  const summary = await reply($, 'Done.', { requestId: 'b-last', isSummary: true })
  expect(await summary.find({ type: 'Markdown' })).toBeUndefined()
})

test('a synthetic final step without a stored row is translated once but never matched by text', async ($, on) => {
  const h = setup(on, { translated: true })
  // The host runs turn.step handlers as async generators; this stub only returns its result.
  // oxlint-disable-next-line require-yield
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'Step answer.', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  const answer = await reply($, 'Step answer.')
  const stream = $.turn.step({ turnId: 'step-turn', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
  let step = await stream.next()
  while (!step.done) step = await stream.next()
  expect(step.value).toMatchObject({ answer: 'Step answer.', stopReason: 'end_turn' }) // relayed unchanged
  expect(await answer.find({ type: 'Markdown' })).toBeUndefined()
  await $.turn.complete({ ...finish, turnId: 'step-turn', answer: 'Step answer.' })
  expect(h.calls.filter(r => r.operation === 'output').length).toBe(1)
})

test('a failed output translation draws nothing under the answer', async ($, on) => {
  setup(on, { failure: true })
  const answer = await reply($, 'Keep this answer.')
  await $.turn.complete(finish)
  expect(await answer.find({ type: 'Markdown' })).toBeUndefined()
})

test('a reply of several text rows is translated once, by its step, not again by turn.complete', async ($, on) => {
  const h = setup(on, { translated: true })
  // The host runs turn.step handlers as async generators; this stub only returns its result.
  // oxlint-disable-next-line require-yield
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'First part.\nStep answer.', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  const stream = $.turn.step({ turnId: 'rows-turn', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
  while (!(await stream.next()).done) { /* no chunks from this stub */ }
  // turn.complete carries only the last text row of the reply.
  await $.turn.complete({ ...finish, turnId: 'rows-turn', answer: 'Step answer.' })
  expect(h.calls.filter(r => r.operation === 'output').map(r => r.text)).toEqual(['First part.\nStep answer.'])
})

test('a failing /translator answers for itself and never reaches the engine run that would send SKILL.md to the model', async ($, on) => {
  setup(on, { configFailureOnce: true })
  let reached = false
  on('command.run', () => { reached = true; return { text: 'Fixture: skill text sent to the model.' } })
  const failed = await $.command.run(translatorCommand('status'))
  expect(failed.text).toContain('Translator: settings unavailable (')
  expect(reached).toBe(false)
  expect((await $.command.run(translatorCommand('status'))).text).toContain('Translator: Input ON')
})

// SKILL.md lists /translator in the desktop app's menu for a session that has not
// started; once it runs, Claude Code refuses the mod's own registration of that name.
const REFUSED = '"/translator" refused: it is the user\'s /translator'
for (const surface of ['terminal', 'desktop'] as const) test(`${surface}: under SKILL.md's /translator, a refused registration still loads settings and restores rows`, async ($, on) => {
  const h = setup(on, { registerDeny: REFUSED, surfaces: surface === 'desktop' ? ['desktop'] : [] })
  h.store.set('modes:session-a', { outputEnabled: true })
  await $.session.start({ cwd: '/work', surface, isInteractive: surface === 'terminal' })
  await h.clock.settle()
  expect(h.registered).toEqual(['translator'])
  expect(h.calls.map(r => r.operation).filter((op) => op !== 'history')).toEqual(['config', 'rows'])
  const band = await $.ui.mount({ plugin: 'translator', component: 'AbovePrompt', surface,
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 115, scroll: { offset: 0, bodyRows: 10 }, view: {} }, viewport: { columns: 120, rows: 50 } })
  expect((await band.findAll({ type: 'Button' })).map(b => b.props.label)).toEqual(['Input: ON', 'Instruction: OFF', 'Output: ON'])
  expect((await $.command.run(translatorCommand('status'))).text).toContain('Translator: Input ON · Instruction OFF · Output ON')
  await $.command.run(translatorCommand(''))
  expect(h.opened.map(pane => pane.id)).toEqual(['translation-settings'])
  expect(h.logs).toEqual([])
  await band.unmount()
})

test('any other failed registration goes to the debug log, and settings still load', async ($, on) => {
  const h = setup(on, { registerDeny: 'fixture: command registry unavailable' })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await h.clock.settle()
  expect(h.calls.map(r => r.operation).filter((op) => op !== 'history')).toEqual(['config', 'rows'])
  expect(h.logs).toHaveLength(1)
  expect(h.logs[0].to).toBe('debug')
  expect(h.logs[0].text).toContain('Translator: /translator was not registered: ')
  expect(h.logs[0].text).toContain('fixture: command registry unavailable')
})

test('only /translator is registered; its native Pane and band immediately reflect each other', async ($, on) => {
  const h = setup(on)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  expect(h.registered).toEqual(['translator'])
  await $.command.run(translatorCommand(''))
  expect(h.opened[0]).toMatchObject({ id: 'translation-settings', title: 'Translator settings', focus: true, closeOnEscape: true })
  const pane = await $.ui.mount({ plugin: 'translator', component: 'Pane', requestId: 'translation-settings', surface: 'terminal',
    props: { title: 'Translator settings', isFocused: true, bodyColumns: 76, placement: 'inline', scroll: { offset: 0, bodyRows: 18 }, view: {} }, viewport: { columns: 120, rows: 50 } })
  const band = await $.ui.mount({ plugin: 'translator', component: 'AbovePrompt', surface: 'terminal',
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 115, scroll: { offset: 0, bodyRows: 10 }, view: {} }, viewport: { columns: 120, rows: 50 } })
  const shown = async (key: string) => (await pane.find({ key: `${key}-value` }))?.text
  // Every control is a hotkey row: no Tab ring, no dropdowns.
  expect((await pane.findAll({ type: 'Button' })).map(b => [b.props.label, b.props.hotkey]))
    .toEqual([['Input', '1'], ['Instruction', '2'], ['Output', '3'], ['Model', 'm'], ['Thinking', 't'], ['Model ID', 'i'], ['Done', undefined]])
  expect(await pane.findAll({ type: 'Select' })).toEqual([])
  expect(await shown('settings-input')).toBe('ON')
  await pane.press({ key: 'settings-input' })
  expect(await shown('settings-input')).toBe('OFF')
  expect((await band.find({ key: 'translation-input' })).props.label).toBe('Input: OFF')
  await band.press({ key: 'translation-instruction' })
  expect(await shown('settings-instruction')).toBe('ON')
  await pane.input({ key: 'settings-model-id', text: 'claude-opus-5-5[1m]' })
  for (const level of ['high', 'xhigh', 'max']) {
    await pane.press({ key: 'settings-thinking' })
    expect(await shown('settings-thinking')).toBe(level)
  }
  await $.command.run(translatorCommand('output on'))
  expect(await shown('settings-output')).toBe('ON')
  expect((await band.find({ key: 'translation-output' })).props.label).toBe('Output: ON')
  expect(h.store.get('modes:session-a')).toEqual({ enabled: false, appendLanguageInstruction: true, translatorModel: 'claude-opus-5-5[1m]', thinkingLevel: 'max', outputEnabled: true })
  await pane.press({ key: 'settings-model' })
  expect(await shown('settings-model')).toBe('follow')
  await pane.press({ key: 'settings-model' })
  expect(await shown('settings-model')).toBe('haiku')
  await pane.input({ key: 'settings-model-id', text: 'bad model extra' })
  expect(h.store.get('modes:session-a').translatorModel).toBe('haiku')
  expect((await pane.find({ key: 'settings-message' }))?.text).toMatch(/single alias or full model ID/)
  expect(h.entered).toEqual([])
  expect(h.calls.every(r => ['config', 'rows', 'history'].includes(r.operation))).toBe(true)
  await pane.press({ key: 'settings-close' })
  await pane.unmount()
  await band.unmount()
})

test('the short status rides on the prompt hint, never a pinned warning line', async ($, on) => {
  const h = setup(on)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const hint = await $.ui.mount({ plugin: 'translator', component: 'PromptHint', surface: 'terminal',
    props: { isDraft: false, isWorking: false, hint: '? for shortcuts' }, viewport: { columns: 120, rows: 50 } })
  expect(JSON.stringify(await hint.drawn())).toContain('? for shortcuts  Translator · Input"')
  await $.command.run(translatorCommand('output on'))
  expect(JSON.stringify(await hint.drawn())).toContain('Translator · Input + Output')
  await $.command.run(translatorCommand('input off'))
  await $.command.run(translatorCommand('output off'))
  expect(JSON.stringify(await hint.drawn())).toContain('? for shortcuts  Translator · off"')
  expect(h.statuses).toEqual([])
  await hint.unmount()
})

for (const direction of ['input', 'output']) test(`band key 4 cancels a pending native ${direction} completion without publishing its late reply`, async ($, on) => {
  const h = setup(on, { native: true })
  const started = deferred(), release = deferred()
  on('model.complete', async () => {
    started.resolve()
    await release.promise
    return { value: { isAnswered: true, text: 'Late translation', usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  const pending = direction === 'input' ? $.prompt.submit(prompt) : $.turn.complete(finish)
  await started.promise
  const band = await $.ui.mount({ plugin: 'translator', component: 'AbovePrompt', surface: 'terminal',
    props: { hasSurvey: false, isWorking: true, maxRows: 10, bodyColumns: 115, scroll: { offset: 0, bodyRows: 10 }, view: {} }, viewport: { columns: 120, rows: 40 } })
  expect((await band.find({ key: 'translation-cancel' })).props.hotkey).toBeUndefined()
  await band.press({ key: 'translation-cancel' })
  const result = await pending
  if (direction === 'input') expect('drop' in result && result.drop).toContain('Prompt NOT sent')
  else expect(result.text).toBe('Keep this answer.')
  release.resolve()
  await h.clock.settle()
  expect(h.entered).toEqual([])
  expect(h.calls.some(r => r.operation === 'finish')).toBe(false)
  expect(await band.find({ key: 'translation-cancel' })).toBeUndefined()
  await band.unmount()
})

// A prompt typed while a turn runs: prompt.submit returns once it is queued, and
// the engine stores it later, folded into the running turn as a queued_command
// row (door delivery on 2.1.294) or as the next turn's prompt row.
// These need the kit's session.append, which 2.1.292's kit lacks (a translated
// prompt appends its notice there). On that kit they are reported by name as not
// run; the real-binary tests cover the same behavior on every host version.
const appendKit = typeof mock.session === 'function'
const kitTest: typeof test = appendKit ? test : () => {}
if (!appendKit) test('NOT RUN on this test kit (no session.append): mid-turn prompt and reply-row cases; see claude-live-session and claude-tui', () => {})
const userRow = ($, requestId: string, text: string, kind = 'composer') => $.ui.mount({ plugin: 'translator', surface: 'terminal',
  component: 'UserMessage', requestId, props: { text, origin: { kind }, isExpanded: false }, viewport: { columns: 100, rows: 30 } })
const folded = (text: string) => ({ type: 'attachment' as const, name: 'queued_command', role: 'user' as const, content: [{ type: 'text' as const,
  text: `<system-reminder>\nThe user sent a new message while you were working:\n${text}\n\nThis is how Claude Code surfaces messages the user sends mid-turn.\n</system-reminder>` }] })

test('a remote row showing the original prompt is handed the English the model read, with the original under it', async ($, on) => {
  const { prompts: shown } = setup(on)
  const SENT = `${ENGLISH}\n\nAnswer in English.`
  on('state.get', (_, e) => ({ value: { value: e.id === 'row:prompt-row' ? { original: '请检查', translated: ENGLISH, submitted: SENT } : undefined, version: 1 } }))
  const app = await appPrompt($, 'prompt-row', '请检查')
  expect(shown.at(-1)).toBe(SENT)
  expect(await app.find({ text: '请检查' })).toBeDefined()
  expect(await app.find({ text: 'Translator · Input · original · display only' })).toBeDefined()
  await app.unmount()
  // What surrounds the original stays where it is. A row showing the English
  // already (the terminal's stored row, a resumed app session) is left alone, and
  // so is a longer prompt that starts the same way.
  for (const [draw, text, drawn] of [[appPrompt, '[Image #1]\n请检查', `[Image #1]\n${SENT}`], [userRow, SENT, SENT],
    [appPrompt, SENT, SENT], [appPrompt, '请检查一下', '请检查一下']] as const) {
    const row = await draw($, 'prompt-row', text)
    expect(shown.at(-1)).toBe(drawn)
    expect(await row.find({ text: '请检查' })).toBeDefined()
    await row.unmount()
  }
})

test("an answer under a remote surface's own id is drawn only under the block showing the reply row's text", async ($, on) => {
  setup(on)
  const reads = []
  on('state.get', (_, e) => {
    reads.push(e.id)
    return { value: { value: ['row:msg_a-t0', 'row:msg_a-t1'].includes(e.id) ? { translated: TRANSLATED, text: 'Keep this answer.' } : undefined, version: 1 } }
  })
  expect((await (await appReply($, 'msg_a-t1', 'Keep this answer.')).find({ type: 'Markdown' }))?.props.text).toBe(TRANSLATED)
  // The other way of counting names another block of the same message, even one
  // whose text is part of the reply row's.
  for (const text of ['Let me check first.', 'Keep this']) {
    const other = await appReply($, 'msg_a-t0', text)
    expect(await other.find({ type: 'Markdown' })).toBeUndefined()
    await other.unmount()
  }
  // Drawing reads a row's record by its id only, never by text; a remote surface's first draw also loads the session.
  expect(reads.every((id) => id.startsWith('row:') || id.startsWith('session:'))).toBe(true)
})

test('a failed pass for a remote surface is tried again by a later draw, 30 seconds on, and a pass that ran is not repeated', async ($, on) => {
  const h = setup(on, { rowsFailures: 1, rows: [{ row: 'reply-row', direction: 'output', original: 'Keep this answer.', translated: TRANSLATED }],
    surfaceIds: { 'reply-row': { ids: ['msg_a-t0'], text: 'Keep this answer.' } } })
  const asks = (operation: string) => h.calls.filter((r) => r.operation === operation).length
  const draw = async (requestId: string) => { const row = await appReply($, requestId, 'Keep this answer.'); await h.clock.settle(); return row }
  await (await draw('first-block')).unmount()
  await (await draw('second-block')).unmount()
  expect([asks('rows'), asks('ids')]).toEqual([1, 0])
  await h.clock.advance(30000)
  const answer = await draw('msg_a-t0')
  await answer.redraw()
  expect((await answer.find({ type: 'Markdown' }))?.props.text).toBe(TRANSLATED)
  await (await draw('later-block')).unmount()
  expect([asks('rows'), asks('ids')]).toEqual([2, 1])
})

test('rows restored with a remote surface attached get its ids then, and its first draw asks no more', async ($, on) => {
  const h = setup(on, { surfaces: ['desktop'], rows: [{ row: 'reply-row', direction: 'output', original: 'Keep this answer.', translated: TRANSLATED }],
    surfaceIds: { 'reply-row': { ids: ['msg_a-t0'], text: 'Keep this answer.' } } })
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: false })
  await h.clock.settle()
  const answer = await appReply($, 'msg_a-t0', 'Keep this answer.')
  await h.clock.settle()
  expect((await answer.find({ type: 'Markdown' }))?.props.text).toBe(TRANSLATED)
  expect(h.calls.filter((r) => ['rows', 'ids'].includes(r.operation)).map((r) => r.operation)).toEqual(['rows', 'ids'])
})

test('the first row a remote surface draws gives the rows linked so far the ids it draws them under', async ($, on) => {
  const h = setup(on, {
    rows: [{ row: 'reply-row', direction: 'output', original: 'Keep this answer.', translated: TRANSLATED },
      { row: 'folded-row', direction: 'input', original: '请检查', translated: ENGLISH, submitted: ENGLISH }],
    surfaceIds: { 'reply-row': { ids: ['msg_a-t0', 'msg_a-t1'], text: 'Keep this answer.' }, 'folded-row': { ids: ['sent-id'] } },
  })
  // The terminal draws rows under their own ids: nothing to ask.
  await reply($, 'Keep this answer.', { requestId: 'reply-row' })
  await h.clock.settle()
  expect(h.calls.some((r) => r.operation === 'ids')).toBe(false)
  const answer = await appReply($, 'msg_a-t0', 'Keep this answer.')
  await h.clock.settle()
  await answer.redraw()
  expect((await answer.find({ type: 'Markdown' }))?.props.text).toBe(TRANSLATED)
  expect(await (await appPrompt($, 'sent-id', ENGLISH)).find({ text: '请检查' })).toBeDefined()
  await h.clock.settle()
  expect(h.calls.filter((r) => r.operation === 'ids').map((r) => r.rows)).toEqual([['reply-row', 'folded-row']])
})

for (const door of ['delivery', 'attachment'] as const) kitTest(`a prompt typed mid-turn shows its original under its queued_command row (door ${door})`, async ($, on) => {
  const h = setup(on, { inputTranslated: true })
  mock.session(on)
  expect((await $.prompt.submit({ ...prompt, turnId: 'running-turn' })).text).toBe('请检查')
  // The queue holds the typed text; the row it is folded into reaches the model in English.
  const stored = await $.session.append({ door, origin: { kind: 'composer' }, uuid: 'queued-row', message: folded('请检查') })
  expect(stored.message.content[0].text).toBe(folded(ENGLISH).content[0].text)
  const row = await userRow($, 'queued-row', ENGLISH)
  expect(await row.find({ text: '请检查' })).toBeDefined()
  expect(await row.find({ text: 'Translator · Input · original · display only' })).toBeDefined()
  expect(h.calls.filter(r => r.operation === 'link').map(r => [r.row, r.requestId])).toEqual([['queued-row', INPUT_TRACE]])
  // Placed once: a later row with the same English is somebody else's.
  expect(await (await userRow($, 'later-row', ENGLISH)).find({ text: '请检查' })).toBeUndefined()
})

kitTest('a prompt queued behind a turn shows its original under the prompt row stored when it runs', async ($, on) => {
  const h = setup(on, { inputTranslated: true })
  mock.session(on)
  await $.prompt.submit({ ...prompt, turnId: 'running-turn' })
  const stored = await $.session.append({ door: 'prompt', origin: { kind: 'composer' }, uuid: 'next-turn-row', message: { type: 'user', role: 'user', content: [{ type: 'text', text: '请检查' }] } })
  expect(stored.message.content[0].text).toBe(ENGLISH)
  expect(await (await userRow($, 'next-turn-row', ENGLISH)).find({ text: '请检查' })).toBeDefined()
  expect(h.calls.filter(r => r.operation === 'link').map(r => r.row)).toEqual(['next-turn-row'])
})

kitTest('a waiting original is drawn only under a prompt row showing exactly its English', async ($, on) => {
  setup(on, { inputTranslated: true })
  mock.session(on)
  await $.prompt.submit({ ...prompt, turnId: 'running-turn' })
  expect(await (await userRow($, 'unrecognized-row', ENGLISH)).find({ text: '请检查' })).toBeDefined()
  expect(await (await userRow($, 'notification-row', ENGLISH, 'task-notification')).find({ text: '请检查' })).toBeUndefined()
  expect(await (await userRow($, 'longer-row', `${ENGLISH} Then stop.`)).find({ text: '请检查' })).toBeUndefined()
})

kitTest("an answer is drawn under this turn's last reply row when no step of this copy noted it", async ($, on) => {
  const h = setup(on, { translated: true })
  mock.session(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  await $.command.run(translatorCommand('output on'))
  await $.session.append({ door: 'response', origin: { kind: 'model', model: 'claude-opus-5-5' }, uuid: 'earlier-row',
    message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'Keep this answer.' }] } })
  await $.turn.start({ turnId: 'final-turn', text: '' })
  // A synthetic answer of this turn never takes an earlier turn's row.
  await $.turn.complete(finish)
  expect(await (await reply($, 'Keep this answer.', { requestId: 'earlier-row' })).find({ type: 'Markdown' })).toBeUndefined()
  await $.turn.start({ turnId: 'next-turn', text: '' })
  await $.session.append({ door: 'response', origin: { kind: 'model', model: 'claude-opus-5-5' }, uuid: 'reply-row',
    message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'Keep this answer.' }] } })
  await $.turn.complete({ ...finish, turnId: 'next-turn' })
  expect((await (await reply($, 'Keep this answer.', { requestId: 'reply-row' })).find({ type: 'Markdown' }))?.props.text).toBe(TRANSLATED)
  expect(h.calls.filter(r => r.operation === 'output').length).toBe(2)
})

kitTest('with a remote surface attached, a prompt folded mid-turn and an answer get its ids once the transcript holds them', async ($, on) => {
  const h = setup(on, { inputTranslated: true, translated: true, surfaces: ['desktop'], storedAfter: 1,
    surfaceIds: { 'queued-row': { ids: ['sent-id'] }, 'reply-row': { ids: ['msg_a-t0'], text: 'Keep this answer.' } } })
  mock.session(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  await $.command.run(translatorCommand('output on'))
  expect((await $.prompt.submit({ ...prompt, turnId: 'running-turn' })).text).toBe('请检查')
  await $.session.append({ door: 'delivery', origin: { kind: 'composer' }, uuid: 'queued-row', message: folded('请检查') })
  await h.clock.settle()
  // The first ask comes before the engine has written the row, which is drawn by
  // its English meanwhile; the next ask finds it.
  const queued = await appPrompt($, 'sent-id', ENGLISH)
  expect(await queued.find({ text: '请检查' })).toBeDefined()
  await h.clock.advance(500)
  await queued.redraw()
  expect(await queued.find({ text: '请检查' })).toBeDefined()
  // Its id is known now: another row showing the same English is somebody else's.
  expect(await (await appPrompt($, 'other-id', ENGLISH)).find({ text: '请检查' })).toBeUndefined()
  await $.turn.start({ turnId: 'next-turn', text: '' })
  await $.session.append({ door: 'response', origin: { kind: 'model', model: 'claude-opus-5-5' }, uuid: 'reply-row',
    message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'Keep this answer.' }] } })
  await $.turn.complete({ ...finish, turnId: 'next-turn' })
  await h.clock.settle()
  expect((await (await appReply($, 'msg_a-t0', 'Keep this answer.')).find({ type: 'Markdown' }))?.props.text).toBe(TRANSLATED)
  expect(h.calls.filter((r) => r.operation === 'ids').map((r) => r.rows)).toEqual([['queued-row'], ['queued-row'], ['reply-row']])
})

// A long step can keep the engine from writing a folded row for minutes, past the
// asks that follow its delivery: the row keeps its original, drawn by its English,
// and gets its id when a step ends.
kitTest('a prompt folded into a long step keeps its original until the transcript holds its row, then gets its id when a step ends', async ($, on) => {
  const h = setup(on, { inputTranslated: true, surfaces: ['desktop'], storedAfter: 8, surfaceIds: { 'queued-row': { ids: ['sent-id'] } } })
  mock.session(on)
  // The host runs turn.step handlers as async generators; this stub only returns its result.
  // oxlint-disable-next-line require-yield
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [{ id: 'tool-1', name: 'Bash', input: {} }], stopReason: 'tool_use', usage: null }
  })
  await $.prompt.submit({ ...prompt, turnId: 'running-turn' })
  await $.session.append({ door: 'delivery', origin: { kind: 'composer' }, uuid: 'queued-row', message: folded('请检查') })
  const queued = await appPrompt($, 'sent-id', ENGLISH)
  expect(await queued.find({ text: '请检查' })).toBeDefined()
  // Drawn from the app's own copy of what it sent, the row gets the English too.
  const own = await appPrompt($, 'own-copy-id', '请检查')
  expect(h.prompts.at(-1)).toBe(ENGLISH)
  expect(await own.find({ text: '请检查' })).toBeDefined()
  for (let ask = 1; ask < 8; ask++) await h.clock.advance(500)
  await h.clock.settle()
  expect(h.calls.filter((r) => r.operation === 'ids').length).toBe(8)
  await queued.redraw()
  expect(await queued.find({ text: '请检查' })).toBeDefined()
  const stream = $.turn.step({ turnId: 'running-turn', index: 1, model: 'claude-opus-5-5', messageCount: 2 })
  while (!(await stream.next()).done) { /* no chunks from this stub */ }
  await h.clock.settle()
  expect(h.calls.filter((r) => r.operation === 'ids').length).toBe(9)
  await queued.redraw()
  expect(await queued.find({ text: '请检查' })).toBeDefined()
  expect(await (await appPrompt($, 'other-id', ENGLISH)).find({ text: '请检查' })).toBeUndefined()
})

kitTest('identical English folded from different originals draws no original under an id not known yet, as in Pi', async ($, on) => {
  setup(on, { inputTranslated: true, surfaces: ['desktop'], storedAfter: 99 })
  mock.session(on)
  await $.prompt.submit({ ...prompt, text: '请检查甲', turnId: 'running-turn' })
  await $.prompt.submit({ ...prompt, text: '请检查乙', turnId: 'running-turn' })
  await $.session.append({ door: 'delivery', origin: { kind: 'composer' }, uuid: 'queued-a', message: folded('请检查甲') })
  await $.session.append({ door: 'delivery', origin: { kind: 'composer' }, uuid: 'queued-b', message: folded('请检查乙') })
  const app = await appPrompt($, 'sent-id', ENGLISH)
  expect(await app.find({ text: '请检查甲' })).toBeUndefined()
  expect(await app.find({ text: '请检查乙' })).toBeUndefined()
  expect(await (await userRow($, 'queued-a', ENGLISH)).find({ text: '请检查甲' })).toBeDefined()
  expect(await (await userRow($, 'queued-b', ENGLISH)).find({ text: '请检查乙' })).toBeDefined()
})

for (const [stored, surfaces] of [['its own row', ['desktop']], ['a folded row', ['terminal']]] as const) {
  kitTest(`a prompt stored as ${stored}, with ${surfaces[0]} attached, asks the transcript for nothing`, async ($, on) => {
    const h = setup(on, { inputTranslated: true, surfaces: [...surfaces], surfaceIds: { 'queued-row': { ids: ['sent-id'] } } })
    mock.session(on)
    await $.prompt.submit({ ...prompt, turnId: 'running-turn' })
    await $.session.append(stored === 'a folded row'
      ? { door: 'delivery', origin: { kind: 'composer' }, uuid: 'queued-row', message: folded('请检查') }
      : { door: 'prompt', origin: { kind: 'composer' }, uuid: 'queued-row', message: { type: 'user', role: 'user', content: [{ type: 'text', text: '请检查' }] } })
    await h.clock.settle()
    expect(h.calls.filter((r) => r.operation === 'link').map((r) => r.row)).toEqual(['queued-row'])
    expect(h.calls.some((r) => r.operation === 'ids')).toBe(false)
  })
}
