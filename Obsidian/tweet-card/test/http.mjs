import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";

export const PUBLIC_IP = "93.184.216.34";

export async function loopback(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const port = server.address().port;
  return (options, callback) => {
    const { method, headers, hostname, path, signal } = options;
    assert.equal(hostname, "public.example");
    options.lookup(hostname, { all: true }, (error, addresses) => {
      assert.ifError(error);
      assert.deepEqual(addresses, [{ address: PUBLIC_IP, family: 4 }]);
    });
    return http.request({ method, headers, path, signal, hostname: "127.0.0.1", port }, callback);
  };
}

export const allowTestHttp = fetchable => url => {
  const parsed = new URL(url);
  return ["http:", "https:"].includes(parsed.protocol) && fetchable(`https://${parsed.hostname}${parsed.pathname}${parsed.search}`);
};
