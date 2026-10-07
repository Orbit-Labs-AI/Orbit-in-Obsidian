import { expect, test } from 'claude-code/testing'

// 2.1.292's test kit does not implement $.session.append. Native transcript
// appends, prompt replacement and resume isolation are tested with the real
// binary + local HTTP fixture in ../../test/claude-integration.test.mjs.
function setup(on, options: { workerThrows?: boolean; failure?: boolean; truncated?: boolean; malformed?: boolean; nonzero?: boolean; unknown?: boolean; noPersist?: boolean; native?: boolean; toastThrows?: boolean; noModel?: boolean; translated?: boolean } = {}) {
  const calls = [], entered = [], store = new Map()
  let id = 'session-a', model = 'claude-opus-5-5'
  on('session.id', () => ({ value: id }))
  on('session.model', () => options.noModel ? { deny: 'model unavailable' } : { value: model })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/test-home' : options.noPersist ? '1' : '0' }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => { store.set(e.key, e.value); return { value: undefined } })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => options.toastThrows ? { deny: 'UI unavailable' } : { value: undefined })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/work' }))
  on('classic.SessionStart', () => ({}))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['Existing band'] }))
  on('process.run', (_, e) => {
    const req = JSON.parse(e.init.stdin)
    calls.push(req)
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
  return { calls, entered, store, switchSession: () => { id = 'session-b' }, switchModel: (next: string) => { model = next } }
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

test('a translated answer is drawn under its own reply row, display only', async ($, on) => {
  setup(on, { translated: true })
  const answer = await reply($, 'Keep this answer.')
  const other = await reply($, 'Another reply.')
  expect(await answer.find({ type: 'Markdown' })).toBeUndefined()
  // The row reads the translation while drawing, so the write redraws it.
  await $.turn.complete({ ...finish, answer: 'Keep this answer.\n' })
  expect((await answer.find({ type: 'Markdown' }))?.props.text).toBe(TRANSLATED)
  expect(await answer.find({ text: 'Existing band' })).toBeDefined()
  expect(await answer.find({ text: 'Chinese translation · display only' })).toBeDefined()
  expect(await other.find({ type: 'Markdown' })).toBeUndefined()
  const summary = await reply($, 'Keep this answer.', { isSummary: true })
  expect(await summary.find({ type: 'Markdown' })).toBeUndefined()
})

test('the final step of a turn is translated once and drawn under its answer', async ($, on) => {
  const h = setup(on, { translated: true })
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: 'Step answer.', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  const answer = await reply($, 'Step answer.')
  const stream = $.turn.step({ turnId: 'step-turn', index: 0, model: 'claude-opus-5-5', messageCount: 1 })
  let step = await stream.next()
  while (!step.done) step = await stream.next()
  expect(step.value).toMatchObject({ answer: 'Step answer.', stopReason: 'end_turn' }) // relayed unchanged
  expect((await answer.find({ type: 'Markdown' }))?.props.text).toBe(TRANSLATED)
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
