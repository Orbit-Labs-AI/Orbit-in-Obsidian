export function recordingProvider(id = "fake", { fetch, local, minWidth = 240 } = {}) {
  const calls = { render: [], loading: [], status: [], fetch: 0 };
  const provider = {
    id,
    minWidth,
    calls,
    match: () => null,
    valid: () => true,
    ttl: () => 3600e3,
    local,
    async fetch(ref, context) {
      calls.fetch += 1;
      return fetch ? fetch(ref, context) : { state: "ok", data: { v: 1, title: ref.key } };
    },
    render(host, data) {
      calls.render.push({ host, data });
      host.empty();
      host.createDiv({ cls: "fake-card", text: data?.title ?? "" });
    },
    renderLoading(host) {
      calls.loading.push(host);
      host.empty();
      host.createDiv({ cls: "fake-loading" });
    },
    renderStatus(host, state, _ref, retry) {
      calls.status.push({ host, state, retry });
      host.empty();
      host.createDiv({ cls: `fake-status is-${state}` });
    },
  };
  return provider;
}

export function refOf(provider, key) {
  return { id: `${provider.id}:${key}`, key, url: `https://example.com/${key}`, provider };
}
