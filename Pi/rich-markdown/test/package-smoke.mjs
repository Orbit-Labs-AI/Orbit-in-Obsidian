// Run only against an extracted/installed package with an isolated HOME/agent dir.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

const [root, sdkPath] = process.argv.slice(2);
assert.ok(root && sdkPath && process.env.PI_CODING_AGENT_DIR && process.env.PI_OFFLINE === '1');
const sdk = await import(pathToFileURL(sdkPath).href);
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const moduleUrl = name => pathToFileURL(join(root, name));
const settingsManager = sdk.SettingsManager.create(process.cwd(), process.env.PI_CODING_AGENT_DIR, { projectTrusted: false });
const loader = new sdk.DefaultResourceLoader({
  cwd: process.cwd(), agentDir: process.env.PI_CODING_AGENT_DIR, settingsManager,
  additionalExtensionPaths: [root], noExtensions: true,
  noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true,
});
await loader.reload({ resolveProjectTrust: async () => false });
const loaded = loader.getExtensions();
assert.deepEqual(loaded.errors, []);
assert.equal(loaded.extensions.length, 1, 'Load exactly one extension from the package manifest');
assert.ok(loaded.extensions[0].commands.has('rich-markdown'));

async function workerJob(name, request, type) {
  const worker = new Worker(moduleUrl(name), { stdout: true, stderr: true });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Packed worker timed out: ${name}`)), 15_000);
      worker.once('error', reject);
      worker.once('message', resolve);
      worker.postMessage({ id: 1, request, type });
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
const math = await workerJob('src/math-worker.mjs', { source: 'x^2', foreground: '#ffffff', emPx: 16 });
assert.equal(Buffer.from(math.result.data, 'base64').subarray(1, 4).toString(), 'PNG');
const png = await readFile(join(root, 'assets/demo.png'));
const thumb = await workerJob('src/thumbnail-worker.mjs', {
  base64: png.toString('base64'), mime: 'image/png', columns: 32, cellAspect: 1,
  widthPx: png.readUInt32BE(16), heightPx: png.readUInt32BE(20),
});
assert.ok(thumb.result.pixels.length > 0);
const visual = await workerJob('src/visual-worker.mjs', {
  kind: 'image', source: `data:image/png;base64,${png.toString('base64')}`,
  widthPx: 128, heightPx: 64, columns: 16, rows: 4,
}, 'render');
assert.equal(Buffer.from(visual.frame.data, 'base64').subarray(1, 4).toString(), 'PNG');
// Like Pi's extension loader, use the selected host's jiti for TypeScript.
// Native Node workers above must work without jiti or any custom loader.
const { createJiti } = createRequire(sdkPath)('jiti');
const jiti = createJiti(import.meta.url, { moduleCache: false });
const { buildPreviewHtml } = await jiti.import(join(root, 'src/preview.ts'));
const html = buildPreviewHtml('# Package fixture\n\n$x^2$\n\n```js\nconst n = 1;\n```\n\n```mermaid\ngraph TD; A-->B;\n```');
assert.match(html, /class="katex"/);
assert.match(html, /hljs-keyword/);
assert.match(html, /data-mermaid/);
assert.match(html, /data:font/);

// Exercise Pi's actual source identity/filter rules without installing from a registry.
const manager = new sdk.DefaultPackageManager({ cwd: process.cwd(), agentDir: process.env.PI_CODING_AGENT_DIR, settingsManager });
const oldSource = `npm:${manifest.name}@0.0.8`; // Synthetic predecessor, not a claim of a prior npm release.
const source = `npm:${manifest.name}@${manifest.version}`;
const filtered = { source: oldSource, extensions: ['index.ts'], skills: [] };
settingsManager.setPackages(['npm:unrelated-fixture', filtered]);
assert.equal(manager.addSourceToSettings(source), true);
assert.equal(manager.addSourceToSettings(source), false, 'Repeat installation must not append another npm entry');
assert.deepEqual(settingsManager.getGlobalSettings().packages, ['npm:unrelated-fixture', { ...filtered, source }]);
assert.equal(manager.removeSourceFromSettings(source), true);
assert.deepEqual(settingsManager.getGlobalSettings().packages, ['npm:unrelated-fixture']);
settingsManager.setPackages([root]);
manager.addSourceToSettings(source);
assert.equal(settingsManager.getGlobalSettings().packages.length, 2,
  'Local paths and npm sources are distinct: documentation must require migration first');
manager.removeSourceFromSettings(root);
assert.deepEqual(settingsManager.getGlobalSettings().packages, [source]);
await settingsManager.flush();
console.log(`Packed runtime, workers and registration checks passed on Pi ${sdk.VERSION}`);
