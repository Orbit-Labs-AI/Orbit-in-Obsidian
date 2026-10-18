import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('release metadata, lockfile and runtime release identifiers stay synchronized', async () => {
  const manifest = JSON.parse(await read('package.json'));
  const lock = JSON.parse(await read('package-lock.json'));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.name, 'fhgs-pi-rich-markdown', 'Keep the installed package identity');
  assert.equal(manifest.private, true, 'This import does not authorize npm publication');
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
});

test('bilingual guides retain identical command examples and honest local version history', async () => {
  const english = await read('README.md');
  const chinese = await read('README.zh-CN.md');
  const commands = text => [...text.matchAll(/```(?:sh|text)\n([\s\S]*?)```/g)].map(match => match[1]);
  assert.deepEqual(commands(chinese), commands(english));
  assert.match(english, /\[简体中文\]\(README\.zh-CN\.md\)/);
  assert.match(chinese, /\[English\]\(README\.md\)/);
  for (const text of [english, chinese]) {
    assert.ok(text.includes('docs/provenance.md'));
    assert.ok(text.includes('../../LICENSE'));
    assert.ok(text.includes('PI_SDK_PATH'));
    assert.ok(text.includes('PI_TRANSLATOR_CARD_PATH'));
    assert.doesNotMatch(text, /\/Users\//);
  }
  const changes = await read('CHANGELOG.md');
  const translated = await read('CHANGELOG.zh-CN.md');
  for (const version of ['0.0.1', '0.0.2', '0.0.3']) {
    assert.ok(changes.includes(`## ${version} — documented local history`));
    assert.ok(translated.includes(`## ${version} — 已记录的本地历史`));
  }
});
