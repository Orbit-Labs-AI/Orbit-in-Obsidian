import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Pin the entire notice, not just its title or SPDX identifier. Standalone source
// archives must validate it without depending on any repository ancestor.
const MIT_NOTICE = `MIT License

Copyright (c) 2026 Orbit Labs contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

export async function checkReleaseMetadata(root) {
  const read = file => readFile(new URL(file, root), 'utf8');
  const manifest = JSON.parse(await read('package.json'));
  const lock = JSON.parse(await read('package-lock.json'));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.name, 'fhgs-pi-rich-markdown', 'Keep the installed package identity');
  assert.equal(manifest.private, undefined, 'The first public npm distribution is authorized');
  assert.deepEqual(manifest.publishConfig, { access: 'public', registry: 'https://registry.npmjs.org/' });
  assert.ok(manifest.keywords.includes('pi-package'));
  assert.equal(manifest.bundleDependencies, undefined, 'Do not bundle dependency trees or host peers');
  assert.equal(manifest.bundledDependencies, undefined);
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack', 'prepublish', 'prepublishOnly', 'publish', 'postpublish']) {
    assert.equal(manifest.scripts[hook], undefined, `No automatic ${hook} side effects`);
  }
  assert.equal(await read('LICENSE'), MIT_NOTICE, 'Keep the complete MIT notice in the package');
  assert.equal(manifest.license, 'MIT');
  assert.equal(manifest.repository.url, 'git+https://github.com/Orbit-Labs-AI/Orbit-Tools.git');
  assert.equal(manifest.repository.directory, 'Pi/rich-markdown');
  assert.deepEqual(manifest.pi.extensions, ['./index.ts']);
  assert.equal(lock.name, manifest.name);
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[''].name, manifest.name);
  assert.equal(lock.packages[''].version, manifest.version);
  assert.equal(lock.packages[''].license, manifest.license);
  assert.deepEqual(lock.packages[''].engines, manifest.engines);
  assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies);
  assert.deepEqual(lock.packages[''].devDependencies, manifest.devDependencies);
  assert.deepEqual(lock.packages[''].peerDependencies, manifest.peerDependencies);
  for (const name of ['@earendil-works/pi-coding-agent', '@earendil-works/pi-tui']) {
    assert.equal(manifest.peerDependencies[name], '*');
    assert.equal(manifest.dependencies[name], undefined);
    assert.equal(lock.packages[`node_modules/${name}`], undefined, 'Do not install a second Pi host');
  }
  const source = await read('index.ts');
  assert.equal(/const RELEASE_VERSION = '([^']+)';/.exec(source)?.[1], manifest.version);
}
