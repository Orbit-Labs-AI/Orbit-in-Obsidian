// Isolate untrusted SILK decoding from the gateway event loop, with a parent
// deadline and memory ceiling. No network or subprocesses inside the codec.
import fs from 'node:fs';
import { decode, encode, isSilk, getDuration } from 'silk-wasm';
import { pcm16Wav } from './media-process.mjs';
const [operation, input, output] = process.argv.slice(2);
try {
  const stat = fs.statSync(input);
  if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error();
  const bytes = fs.readFileSync(input);
  let data;
  if (operation === 'decode') {
    if (!isSilk(bytes) || getDuration(bytes) > 600000) throw new Error();
    const pcm = Buffer.from((await decode(bytes, 16000)).data);
    if (pcm.length > 19200000) throw new Error();
    data = pcm16Wav(pcm, 16000);
  } else if (operation === 'encode') {
    const encoded = await encode(bytes, 0);
    if (encoded.duration > 60000) throw new Error();
    data = encoded.data;
  } else throw new Error();
  fs.writeFileSync(output, data, { mode: 0o600, flag: 'wx' });
} catch { process.exitCode = 1; }
