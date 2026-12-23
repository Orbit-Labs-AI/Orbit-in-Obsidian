export function indexed(device) {
  const { app, api, login } = device;
  const { PathMoves } = device.source("orbit-collab-core/path-moves.js"), { DocumentLifecycle } = device.source("orbit-collab-core/document-lifecycle.js");
  const moves = new PathMoves({ app, actor: () => login, onChange: () => app.workspace.trigger("orbit-moves:changed"), index: null });
  const lifecycle = new DocumentLifecycle({ app, moves, onChange: () => app.workspace.trigger("orbit-identity:lifecycle") });
  const asked = ["resolve", "history", "names", "trail", "current"].map(name => [name, (...args) => moves[name](...args)]);
  api.moves = { version: 1, ready: path => moves.isRead(path), ...Object.fromEntries(asked) };
  api.documentLifecycle = { version: 1, status: (path, record) => lifecycle.status(path, record), history: path => lifecycle.history(path) };
  return { moves, lifecycle };
}
