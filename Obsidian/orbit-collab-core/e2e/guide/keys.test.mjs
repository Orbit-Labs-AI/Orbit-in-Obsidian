import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { keyEventFor } from './keys.mjs';

describe('guide key presses', () => {
  it('Space types a space: DOM key " ", code Space, key code 32 and the text " "', () => {
    assert.deepEqual(keyEventFor('Space', 'darwin'), { key: ' ', code: 'Space', keyCode: 32, text: ' ', modifiers: 0 });
  });

  it('a digit is DigitN with its own key code', () => {
    assert.deepEqual(keyEventFor('1', 'darwin'), { key: '1', code: 'Digit1', keyCode: 49, text: '1', modifiers: 0 });
  });

  it('punctuation has the code and key code of its physical key', () => {
    assert.deepEqual([',', '.', '/', ';', '[', ']', '-', '='].map(name => [keyEventFor(name, 'linux').code, keyEventFor(name, 'linux').keyCode]),
      [['Comma', 188], ['Period', 190], ['Slash', 191], ['Semicolon', 186], ['BracketLeft', 219], ['BracketRight', 221], ['Minus', 189], ['Equal', 187]]);
  });

  it('a letter keeps its key, has KeyX and the upper-case key code', () => {
    assert.deepEqual(keyEventFor('k', 'darwin'), { key: 'k', code: 'KeyK', keyCode: 75, text: 'k', modifiers: 0 });
  });

  it('Mod is Meta on macOS and Ctrl elsewhere, and a modified key sends no text', () => {
    assert.deepEqual(keyEventFor('Mod+Enter', 'darwin'), { key: 'Enter', code: 'Enter', keyCode: 13, text: '', modifiers: 4 });
    assert.deepEqual(keyEventFor('Mod+k', 'win32'), { key: 'k', code: 'KeyK', keyCode: 75, text: '', modifiers: 2 });
    assert.equal(keyEventFor('Shift+Tab', 'darwin').modifiers, 8);
  });

  it('named keys keep their DOM names', () => {
    assert.deepEqual(['Escape', 'Tab', 'ArrowDown', 'Home'].map(name => [keyEventFor(name, 'darwin').key, keyEventFor(name, 'darwin').keyCode]), [['Escape', 27], ['Tab', 9], ['ArrowDown', 40], ['Home', 36]]);
  });
});
