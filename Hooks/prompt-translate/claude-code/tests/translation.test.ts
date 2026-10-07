import { expect, test } from 'claude-code/testing'

// 2.1.292's test kit does not implement $.session.append. Native transcript
// appends, prompt replacement and resume isolation are tested with the real
// binary + local HTTP fixture in ../../test/claude-integration.test.mjs.
function setup(on, options: { workerThrows?: boolean; failure?: boolean } = {}) {
  const calls = [], entered = [], store = new Map()
  let id = 'session-a'
  on('session.id', () => ({ value: id }))
  on('env.get', () => ({ value: '/test-home' }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => { store.set(e.key, e.value); return { value: undefined } })
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/work' }))
  on('classic.SessionStart', () => ({}))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['Existing band'] }))
  on('process.run', (_, e) => {
    const req = JSON.parse(e.init.stdin)
    calls.push(req)
    if (options.workerThrows && req.operation === 'input') return { deny: 'worker broke' }
    const config = { enabled: true, appendLanguageInstruction: false, outputEnabled: false, ...req.modes }
    const result = req.operation === 'config' ? { status: 'config', config, persistent: true }
      : options.failure ? { status: 'failed', error: 'offline' } : { status: 'skipped', text: req.text }
    return { value: { exitCode: options.failure ? 1 : 0, stdout: JSON.stringify(result), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('prompt.submit', (_, e) => { entered.push(e); return { text: e.text } })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  return { calls, entered, store, switchSession: () => { id = 'session-b' } }
}
const prompt = { text: '请检查', wait: false, origin: { kind: 'composer' } } as const

for (const options of [{ workerThrows: true }, { failure: true }]) {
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
  expect(h.entered.length).toBe(0)
  expect((await ui.find({ key: 'translation-input' })).props.hotkey).toBe('1')
  await ui.unmount()
})
