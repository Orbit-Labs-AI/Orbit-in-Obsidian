export type MathPath = 'kitty-placeholders' | 'blocks' | 'text';

export interface TerminalReport {
  program: string;
  protocol: 'kitty' | 'iterm2' | null;
  placeholders: boolean;
  path: MathPath;
  cell: { widthPx: number; heightPx: number };
  reason: string;
  setup: string[];
}

const TERMINALS: Record<string, string> = {
  ghostty: 'Ghostty', kitty: 'Kitty', 'iterm.app': 'iTerm2', wezterm: 'WezTerm',
  apple_terminal: 'Apple Terminal', warpterminal: 'Warp', rex: 'Rex',
};

/** A forced protocol cannot add graphics to an unsupported terminal path. */
export function usableProtocol(protocol: 'kitty' | 'iterm2' | null | undefined,
  fullscreen: boolean, env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(protocol && !env.TMUX && !/^(?:tmux|screen)/i.test(env.TERM ?? '') &&
    env.TERM_PROGRAM?.toLowerCase() !== 'apple_terminal' && !(fullscreen && protocol === 'iterm2'));
}

export function terminalReport(input: {
  env?: NodeJS.ProcessEnv;
  protocol: 'kitty' | 'iterm2' | null | undefined;
  placeholders: boolean;
  cell: { widthPx: number; heightPx: number };
  showImages: boolean;
  fullscreen: boolean;
}): TerminalReport {
  const env = input.env ?? process.env;
  const raw = (env.TERM_PROGRAM ?? 'not reported').toLowerCase();
  const program = TERMINALS[raw] ?? env.TERM_PROGRAM ?? 'not reported';
  const protocol = input.protocol ?? null;
  let path: MathPath;
  if (!input.showImages || !usableProtocol(protocol, input.fullscreen, env)) {
    path = 'text';
  } else if (protocol === 'kitty' && input.placeholders) {
    path = 'kitty-placeholders';
  } else {
    path = 'blocks';
  }
  let reason: string;
  const setup: string[] = [];
  if (!input.showImages) {
    reason = 'Image math is disabled by the math preference or terminal.showImages.';
    setup.push('Select /rich-markdown math auto and /rich-markdown images on (the latter reloads Pi).');
  } else if (env.TMUX || /^(?:tmux|screen)/i.test(env.TERM ?? '')) {
    reason = 'This Pi integration uses text math under tmux/screen, even with a forced protocol.';
    setup.push('Run Pi directly in Ghostty or Kitty for typeset inline and display equations.');
  } else if (raw === 'apple_terminal') {
    reason = 'Apple Terminal has no image protocol; a TUI setting cannot add one.';
    setup.push('Use Ghostty or Kitty. On macOS you can install Ghostty yourself: brew install --cask ghostty.');
    setup.push('Open that terminal, return to the same folder, and run pi --continue. The plugin is unchanged.');
    setup.push('Do not force terminal.images or PI_IMAGE_PROTOCOL in Apple Terminal; use /rich-markdown preview meanwhile.');
  } else if (protocol === 'iterm2' && input.fullscreen || raw === 'iterm.app' && input.fullscreen && !protocol) {
    reason = 'Pi disables the iTerm2 image protocol in fullscreen; inline math remains text.';
    setup.push('Choose regular TUI mode in /settings for display images, or use Ghostty/Kitty for inline images too.');
  } else if (!protocol) {
    reason = 'Pi did not detect a supported image protocol.';
    setup.push('Use Ghostty or Kitty directly; check terminal.images in /settings before overriding detection.');
    setup.push('Only force PI_IMAGE_PROTOCOL=kitty or iterm2 if the complete terminal path supports it. Settings take precedence.');
  } else if (protocol === 'iterm2') {
    reason = 'iTerm2 protocol renders top-level display blocks; inline and nested math use text.';
  } else if (!input.placeholders) {
    reason = 'Kitty graphics detected without validated Unicode placeholders; only top-level display blocks use images.';
    setup.push('Ghostty and Kitty support the placeholder path for inline, nested and colored-card math.');
  } else {
    reason = 'Kitty Unicode placeholders render inline and display math, including colored cards.';
  }
  return { program, protocol, placeholders: path === 'kitty-placeholders', path, cell: input.cell, reason, setup };
}
