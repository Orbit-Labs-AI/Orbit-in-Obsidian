const NAMED_KEYS = Object.freeze({
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
});
const PUNCTUATION_KEYS = Object.freeze({
  ',': ['Comma', 188], '.': ['Period', 190], '/': ['Slash', 191], ';': ['Semicolon', 186], '\'': ['Quote', 222], '[': ['BracketLeft', 219],
  ']': ['BracketRight', 221], '\\': ['Backslash', 220], '-': ['Minus', 189], '=': ['Equal', 187], '`': ['Backquote', 192],
});
const MODIFIER_BITS = Object.freeze({ Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 });

function characterKey(name) {
  if (/^[0-9]$/.test(name)) return { key: name, code: `Digit${name}`, keyCode: name.charCodeAt(0), text: name };
  if (/^[a-z]$/i.test(name)) return { key: name, code: `Key${name.toUpperCase()}`, keyCode: name.toUpperCase().charCodeAt(0), text: name };
  const [code, keyCode] = PUNCTUATION_KEYS[name] || [`Key${name.toUpperCase()}`, name.toUpperCase().charCodeAt(0)];
  return { key: name, code, keyCode, text: name };
}

export function keyEventFor(combo, platform = process.platform) {
  const parts = String(combo).split('+'), name = parts.pop() || '+';
  const bits = { ...MODIFIER_BITS, Mod: platform === 'darwin' ? MODIFIER_BITS.Meta : MODIFIER_BITS.Ctrl };
  const modifiers = parts.reduce((sum, part) => sum | (bits[part] || 0), 0);
  const base = NAMED_KEYS[name] || characterKey(name);
  const typed = Boolean(base.text) && !(modifiers & (MODIFIER_BITS.Ctrl | MODIFIER_BITS.Meta));
  return { key: base.key, code: base.code, keyCode: base.keyCode, text: typed ? base.text : '', modifiers };
}
