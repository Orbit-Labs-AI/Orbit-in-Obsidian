import { expect, mock, test } from 'claude-code/testing'

// 2.1.292's test kit does not implement $.session.append. Native transcript
// appends, prompt replacement and resume isolation are tested with the real
// binary + local HTTP fixture in ../../test/claude-integration.test.mjs.
function setup(on, options: { workerThrows?: boolean; failure?: boolean; truncated?: boolean; malformed?: boolean; nonzero?: boolean; unknown?: boolean; noPersist?: boolean; native?: boolean; toastThrows?: boolean; noModel?: boolean; translated?: boolean; beforeConfig?: (request: { sessionId: string; modes: Record<string, boolean> }) => Promise<void>; configFailureOnce?: boolean; storeFailureOnce?: boolean } = {}) {
  const calls = [], entered = [], reads = [], store = new Map()
  let id = 'session-a', model = 'claude-opus-5-5'
  let configFailed = false, storeFailed = false
  on('session.id', () => ({ value: id }))
  on('session.model', () => { reads.push('model'); return options.noModel ? { deny: 'model unavailable' } : { value: model } })
  on('env.get', (_, e) => { reads.push('env'); return { value: e.name === 'HOME' ? '/test-home' : options.noPersist ? '1' : '0' } })
  on('store.get', (_, e) => { reads.push('store'); return { value: store.get(e.key) } })
  on('store.set', (_, e) => {
    if (options.storeFailureOnce && !storeFailed) { storeFailed = true; return { deny: 'fixture store failure' } }
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => options.toastThrows ? { deny: 'UI unavailable' } : { value: undefined })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/work' }))
  on('classic.SessionStart', () => ({}))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['Existing band'] }))
  on('process.run', async (_, e) => {
    const req = JSON.parse(e.init.stdin)
    calls.push(req)
    if (req.operation === 'config') {
      await options.beforeConfig?.(req)
      if (options.configFailureOnce && !configFailed) { configFailed = true; return { deny: 'fixture config failure' } }
    }
    if (options.workerThrows && req.operation === 'input') return { deny: 'worker broke' }
    const config = { enabled: true, appendLanguageInstruction: false, outputEnabled: false, ...req.modes }
    const result = req.operation === 'config' ? { status: 'config', config, persistent: !options.noPersist }
      : options.native && req.operation === 'input' ? { status: 'prepared', request: { model: req.model, prompt: 'masked source', system: 'isolated rules', effort: 'medium', timeoutMs: 5000, maxTokens: 32000 }, continuation: { fixture: true } }
      : options.failure || req.operation === 'finish' ? { status: 'failed', error: 'offline' }
      : options.unknown ? { status: 'unexpected' }
      : options.translated && req.operation === 'output' ? { status: 'translated', text: TRANSLATED, data: { direction: 'output', sessionId: req.sessionId, turnId: req.turnId, original: req.text, translated: TRANSLATED, requestId: 'trace-1' } }
      : { status: 'skipped', text: req.text }
    return { value: { exitCode: options.failure || options.nonzero ? 1 : 0, stdout: options.malformed ? '{broken' : JSON.stringify(result), stderr: '', isStdoutTruncated: !!options.truncated, isStderrTruncated: false } }
  })
  on('prompt.submit', (_, e) => { entered.push(e); return { text: e.text } })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  return { calls, entered, reads, store, switchSession: (next = 'session-b') => { id = next }, switchModel: (next: string) => { model = next } }
}
const prompt = { text: '请检查', wait: false, origin: { kind: 'composer' } } as const
const TRANSLATED = '保留这个回答。'
const finish = { turnId: 'final-turn', reason: 'answer', answer: 'Keep this answer.', durationMs: 1, isAborted: false } as const
const reply = ($, text: string, extra: { requestId?: string; isSummary?: true } = {}) => $.ui.mount({ plugin: 'local-translation', surface: 'terminal',
  component: 'AssistantMessage', requestId: extra.requestId, props: { text, isFirstOfReply: true, ...(extra.isSummary && { isSummary: true }) }, viewport: { columns: 100, rows: 30 } })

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
  await $.command.run({ command: 'translate', args: 'off' })
  const r = await $.prompt.submit(prompt)
  expect(r.text).toBe('请检查')
})

test('independent modes are keyed by the active session, including after clear/resume', async ($, on) => {
  const h = setup(on)
  await $.command.run({ command: 'translate-language', args: 'on' })
  await $.command.run({ command: 'translate-output', args: 'on' })
  await $.command.run({ command: 'translate', args: 'off' })
  expect(h.store.get('modes:session-a')).toEqual({ appendLanguageInstruction: true, outputEnabled: true, enabled: false })
  h.switchSession()
  const next = await $.command.run({ command: 'translation-status', args: '' })
  expect(next.text).toContain('input ON')
  expect(next.text).toContain('output OFF')
})

test('subagent answers and interrupted turns never reach the output translator', async ($, on) => {
  const h = setup(on)
  const finish = { turnId: 'turn', reason: 'answer', answer: 'Finished.', durationMs: 1, isAborted: false } as const
  await $.turn.complete({ ...finish, agentId: 'child' })
  await $.turn.complete({ ...finish, isAborted: true, reason: 'aborted' })
  expect(h.calls).toEqual([])
})

test('Chinese and mixed prose bypasses the worker and metadata reads even with output enabled', async ($, on) => {
  const h = setup(on, { translated: true })
  await $.command.run({ command: 'translate-output', args: 'on' })
  h.calls.length = 0
  h.reads.length = 0
  const texts = ['已经是中文。', '  已完成 API checks。\r\n', '已读取 `src/组件.ts`.', 'Han extension: \u{20000}']
  for (const [index, text] of texts.entries()) {
    const event = { ...finish, turnId: `chinese-${index}`, answer: text }
    expect((await $.turn.complete(event)).text).toBe(text)
    expect((await $.turn.complete(event)).text).toBe(text)
  }
  expect(h.calls).toEqual([])
  expect(h.reads).toEqual([])
  await $.turn.complete({ ...finish, turnId: 'english-after-bypass' })
  expect(h.calls.filter(r => r.operation === 'output').length).toBe(1)
})

test('literal Han bypasses input locally but does not suppress English output translation', async ($, on) => {
  const h = setup(on, { translated: true })
  const texts = ['Read 报告.md', 'Read src/组件.ts', 'Read `echo 中文`', 'Read [guide](./资料/说明.md "中文标题")',
    'Read <span title="中文属性">the guide</span>', 'Read "C:\\资料\\年度 报告.md"']
  for (const text of texts) expect((await $.prompt.submit({ ...prompt, text })).text).toBe(text)
  expect(h.calls).toEqual([])
  expect(h.reads).toEqual([])
  for (const [index, answer] of texts.entries()) {
    expect((await $.turn.complete({ ...finish, turnId: `literal-${index}`, answer })).text).toBe(answer)
  }
  expect(h.calls.filter(r => r.operation === 'output').map(r => r.text)).toEqual(texts)
})

test('a Chinese step skips once even when turn.complete only carries its English last row', async ($, on) => {
  const h = setup(on, { translated: true })
  const answer = '已完成 API checks。\nFinal English row.'
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null }
  })
  for (let retry = 0; retry < 2; retry++) {
    const stream = $.turn.step({ turnId: 'mixed-rows-turn', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
    let step = await stream.next()
    while (!step.done) step = await stream.next()
    expect(step.value).toMatchObject({ answer, stopReason: 'end_turn' })
  }
  expect((await $.turn.complete({ ...finish, turnId: 'mixed-rows-turn', answer: 'Final English row.' })).text).toBe('Final English row.')
  expect(h.calls).toEqual([])
  expect(h.reads).toEqual([])
})

test('band keyboard buttons toggle without a model call or editing the prompt', async ($, on) => {
  const h = setup(on)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'local-translation', component: 'AbovePrompt', surface: 'terminal',
    props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 115, scroll: { offset: 0, bodyRows: 10 }, view: {} }, viewport: { columns: 120, rows: 40 } })
  await ui.press({ key: 'translation-input' })
  expect(h.store.get('modes:session-a').enabled).toBe(false)
  await ui.press({ key: 'translation-output' })
  expect(h.store.get('modes:session-a').outputEnabled).toBe(true)
  await ui.press({ key: 'translation-language' })
  expect(h.store.get('modes:session-a').appendLanguageInstruction).toBe(true)
  expect(h.entered.length).toBe(0)
  expect((await ui.find({ key: 'translation-input' })).props.hotkey).toBe('1')
  expect((await ui.find({ key: 'translation-language' })).props.hotkey).toBe('2')
  expect((await ui.find({ key: 'translation-output' })).props.hotkey).toBe('3')
  await ui.unmount()
})

test('status and invalid command arguments never mutate modes or start a model turn', async ($, on) => {
  const h = setup(on)
  await $.command.run({ command: 'translate', args: 'status' })
  const invalid = await $.command.run({ command: 'translate-output', args: 'invalid' })
  expect(invalid.text).toContain('Use on, off')
  expect(h.store.size).toBe(0)
  expect(h.entered.length).toBe(0)
})

test('no-persistence modes remain in memory and do not leak to a new session', async ($, on) => {
  const h = setup(on, { noPersist: true })
  await $.command.run({ command: 'translate', args: 'off' })
  expect((await $.command.run({ command: 'translation-status', args: '' })).text).toContain('input OFF')
  expect(h.store.size).toBe(0)
  h.switchSession()
  expect((await $.command.run({ command: 'translation-status', args: '' })).text).toContain('input ON')
})

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

for (const noPersist of [false, true]) test(`overlapping independent controls commit in order (memory=${noPersist})`, async ($, on) => {
  const clock = mock.clock(on)
  const started = deferred(), releaseFirst = deferred(), releaseSecond = deferred()
  let emptyReads = 0
  const h = setup(on, { noPersist, beforeConfig: async (request) => {
    if (Object.keys(request.modes).length) return
    if (++emptyReads === 1) { started.resolve(); await releaseFirst.promise }
    else await releaseSecond.promise
  } })
  const first = $.command.run({ command: 'translate', args: 'off' })
  await started.promise
  const second = $.command.run({ command: 'translate-output', args: 'on' })
  await clock.settle()
  releaseFirst.resolve()
  await first
  releaseSecond.resolve()
  await second
  const status = await $.command.run({ command: 'translation-status', args: '' })
  expect(status.text).toContain('input OFF')
  expect(status.text).toContain('output ON')
  expect(emptyReads).toBe(1)
  expect(h.store.get('modes:session-a')).toEqual(noPersist ? undefined : { enabled: false, outputEnabled: true })
  expect(h.entered).toEqual([])
})

for (const noPersist of [false, true]) test(`switching sessions cancels old controls without blocking the new session (memory=${noPersist})`, async ($, on) => {
  const clock = mock.clock(on)
  const started = deferred(), release = deferred()
  let held = false
  const h = setup(on, { noPersist, beforeConfig: async (request) => {
    if (request.sessionId === 'session-a' && !held) { held = true; started.resolve(); await release.promise }
  } })
  const first = $.command.run({ command: 'translate', args: 'off' })
  await started.promise
  const queued = $.command.run({ command: 'translate-output', args: 'on' })
  await clock.settle()
  h.switchSession()
  const next = await $.command.run({ command: 'translate-language', args: 'on' })
  expect(next.text).toContain('input ON')
  expect(next.text).toContain('language instruction ON')
  expect(next.text).toContain('output OFF')
  release.resolve()
  for (const result of await Promise.all([first, queued])) expect(result.text).toContain('session changed')
  h.switchSession('session-a')
  const original = await $.command.run({ command: 'translation-status', args: '' })
  expect(original.text).toContain('input ON')
  expect(original.text).toContain('language instruction OFF')
  expect(original.text).toContain('output OFF')
  expect(h.store.has('modes:session-a')).toBe(false)
  if (noPersist) expect(h.reads.includes('store')).toBe(false)
})

for (const failure of [{ configFailureOnce: true }, { configFailureOnce: true, noPersist: true }, { storeFailureOnce: true }]) {
  test('a rejected control does not poison queued updates: ' + JSON.stringify(failure), async ($, on) => {
    const clock = mock.clock(on)
    const started = deferred(), release = deferred()
    let held = false
    const h = setup(on, { ...failure, beforeConfig: async () => {
      if (!held) { held = true; started.resolve(); await release.promise }
    } })
    // A command hook failure is skipped by the host; stub the remaining chain.
    on('command.run', () => ({ text: 'Fixture: control failed.' }))
    const first = $.command.run({ command: 'translate', args: 'off' })
    await started.promise
    const second = $.command.run({ command: 'translate-output', args: 'on' })
    await clock.settle()
    release.resolve()
    expect((await first).text).toBe('Fixture: control failed.')
    const result = await second
    expect(result.text).toContain('input ON')
    expect(result.text).toContain('output ON')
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
  expect(await answer.find({ text: 'Chinese translation · display only' })).toBeDefined()
  expect(await other.find({ type: 'Markdown' })).toBeUndefined()
  expect(reads.every((id) => id.startsWith('row:'))).toBe(true)
  await answer.unmount()
  const summary = await reply($, 'Done.', { requestId: 'b-last', isSummary: true })
  expect(await summary.find({ type: 'Markdown' })).toBeUndefined()
})

test('a synthetic final step without a stored row is translated once but never matched by text', async ($, on) => {
  const h = setup(on, { translated: true })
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
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'First part.\nStep answer.', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  const stream = $.turn.step({ turnId: 'rows-turn', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
  while (!(await stream.next()).done) { /* no chunks from this stub */ }
  // turn.complete carries only the last text row of the reply.
  await $.turn.complete({ ...finish, turnId: 'rows-turn', answer: 'Step answer.' })
  expect(h.calls.filter(r => r.operation === 'output').map(r => r.text)).toEqual(['First part.\nStep answer.'])
})
