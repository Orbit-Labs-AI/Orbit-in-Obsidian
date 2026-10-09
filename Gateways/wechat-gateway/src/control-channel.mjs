import { Socket } from 'node:net';

// Dedicated inherited fd, not a network listener, filesystem socket or bearer URL.
export function serveControl(stream, handler) {
  let buffer = '', count = 0, tail = Promise.resolve();
  stream.setEncoding('utf8');
  stream.on('error', () => {});
  stream.on('data', chunk => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > 160000) { stream.destroy(); return; }
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
      if (++count > 40) { stream.destroy(); return; }
      tail = tail.then(async () => {
        let request;
        try { request = JSON.parse(line); } catch { stream.destroy(); return; }
        let result;
        try { result = await handler(request); } catch { result = { ok: false, text: '管理通道暂不可用，操作没有得到确认。' }; }
        if (!stream.destroyed) stream.write(JSON.stringify({ operation: request?.operation, ...result }) + '\n');
      });
    }
  });
}

export function controlClient(open = () => new Socket({ fd: 3, readable: true, writable: true })) {
  let stream, buffer = '', closed = false;
  const pending = new Map();
  const close = () => {
    closed = true;
    for (const { reject, cleanup } of pending.values()) { cleanup(); reject(new Error('网关管理通道已关闭，不能确认操作结果。')); }
    pending.clear(); stream?.destroy(); stream = undefined;
  };
  const request = (operation, params, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted || closed) { reject(new Error('操作已停止或通道已关闭。')); return; }
    if (pending.has(operation)) { reject(new Error('管理操作仍在进行。')); return; }
    if (!stream) {
      try { stream = open(); } catch { reject(new Error('未连接到网关管理通道。')); return; }
      buffer = ''; stream.setEncoding('utf8');
      stream.on('error', close); stream.on('close', close);
      stream.on('data', chunk => {
        buffer += chunk;
        if (Buffer.byteLength(buffer) > 256 * 1024) { close(); return; }
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
          let response;
          try { response = JSON.parse(line); } catch { close(); return; }
          const entry = pending.get(response.operation);
          if (entry) { pending.delete(response.operation); entry.cleanup(); entry.resolve(response); }
        }
      });
    }
    const cancel = () => { pending.delete(operation); cleanup(); reject(new Error('管理操作等待结束；已提交的修改可能已经保存，不会自动重试。')); };
    const timer = setTimeout(cancel, 10000);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); };
    pending.set(operation, { resolve, reject, cleanup });
    signal?.addEventListener('abort', cancel, { once: true });
    stream.write(JSON.stringify({ operation, ...params }) + '\n');
  });
  return { request, close };
}
