import path from 'node:path';
import { writeNotes, installBuild, device, launch, viewport } from '../harness.mjs';

const NOTE = 'Notes/Plan.md';
const TEXT = 'First **bold** paragraph.\n\n' + 'Long comment 正文 '.repeat(60) + '\n\n`last line`';
const REPLY = 'A reply with **different** text.';

export async function prepare(env, build) {
  const vault = path.join(env, 'copy', 'Comment Copy');
  await writeNotes(vault, { [NOTE]: '# Plan\n\nA paragraph.\n' });
  await installBuild(vault, build);
  return { vault };
}

export async function run(env, { vault }, run, results) {
  const host = await launch(device(env, 'copy', 0, vault), { shots: path.join(env, 'results', 'shots') });
  try {
    await viewport(host, 1500, 900);
    const id = await host.eval(async (path, text, reply) => {
      await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path));
      const api = app.plugins.plugins['orbit-personal'].api, agent = { harness: 'Test', model: 'Fixture' };
      const thread = await api.request({ operation: 'comment.post', path, selector: { quote: 'A paragraph.' }, text, agent });
      await api.request({ operation: 'comment.reply', threadId: thread.id, text: reply, agent, expectedHeads: thread.heads });
      return thread.id;
    }, NOTE, TEXT, REPLY);
    const copy = async (container, text, label) => {
      const result = await host.eval(async (selector, expected) => {
        const button = document.querySelector(selector)?.querySelector('[data-action="copy-comment"]');
        if (!button?.offsetWidth) return { visible: false };
        const clipboard = button.ownerDocument.defaultView.navigator.clipboard;
        const previous = Object.getOwnPropertyDescriptor(clipboard, 'writeText');
        const captured = [];
        const capture = async value => { captured.push(value); };
        Object.defineProperty(clipboard, 'writeText', { configurable: true, value: capture });
        try {
          if (button.ownerDocument.defaultView.navigator.clipboard.writeText !== capture)
            throw new Error('The isolated clipboard is unavailable.');
          button.click();
          await Promise.resolve();
          return { exact: captured.length === 1 && captured[0] === expected };
        } finally {
          if (previous) Object.defineProperty(clipboard, 'writeText', previous);
          else delete clipboard.writeText;
        }
      }, container, text);
      run.check(label, result.exact, result);
    };
    const card = '.orbit-comments-note[data-topic-id="' + id + '"]';
    await host.waitFor(s => Boolean(document.querySelector(s)?.querySelector('.orbit-comments-note-body p')), [card], { label: 'margin preview' });
    await host.eval(() => document.querySelector('.orbit-comments-margin.is-folded [data-action="comments"]')?.click());
    await host.waitFor(s => Boolean(document.querySelector(s + ' .orbit-comments-note-body')?.offsetWidth), [card], { label: 'open margin' });
    for (let i = 0; i < 3 && await host.eval(() => Boolean(document.querySelector('.modal-container .modal'))); i++)
      await host.key('Escape', 'Escape', 27);
    await host.eval(s => document.querySelector(s).focus(), card);
    await copy(card, TEXT, 'The margin copies all Markdown from a clipped comment');
    await host.eval(s => document.querySelector(s).click(), card);
    const row = card + ' .orbit-discussion-comment[data-comment-id="' + id + '"]';
    await host.waitFor(s => Boolean(document.querySelector(s + ' .orbit-discussion-text strong')?.offsetWidth), [row], { label: 'expanded comment' });
    await copy(row, TEXT, 'The expanded comment copies its original line breaks and markup');
    const points = await host.eval(s => {
      const word = document.querySelector(s + ' .orbit-discussion-text strong');
      word.scrollIntoView({ block: 'center', inline: 'nearest' });
      const text = word.firstChild;
      const range = document.createRange();
      range.selectNodeContents(text);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + 0.1, end: rect.right - 0.1, y: (rect.top + rect.bottom) / 2 };
    }, row);
    for (const [type, x, buttons] of [['mousePressed', points.x, 1], ['mouseMoved', points.end, 1], ['mouseReleased', points.end, 0]])
      await host.cdp.send('Input.dispatchMouseEvent', { type, x, y: points.y, button: 'left', buttons, clickCount: 1 });
    const selection = await host.eval(() => window.getSelection().toString());
    run.check('Dragging across rendered emphasis selects just that word', selection === 'bold', { selection });
    const reply = card + ' .orbit-discussion-comment.is-reply';
    await copy(reply, REPLY, 'The reply copies its own text independently of its parent');
    await host.eval(async () => { const p = app.plugins.plugins['orbit-notify']; p.setTab('comments'); await p.openInbox(); });
    const notify = '.orbit-notify-row[data-id="' + id + '"]';
    await host.waitFor(s => Boolean(document.querySelector(s + ' .orbit-notify-comment-text')?.offsetWidth), [notify], { label: 'notification preview' });
    await copy(notify, TEXT, 'Notify copies the whole original even when the preview is shortened');
  } finally { results.teardown = [await host.quit()]; }
}
