import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkReleaseMetadata } from './release-metadata.mjs';

const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');

test('release metadata, lockfile and runtime release identifiers stay synchronized', async () => {
  await checkReleaseMetadata(root);
});

test('standalone source validates the entire package-local MIT notice without repository ancestors', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'pi-rich-release-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const source = join(temp, 'standalone', 'source');
  await mkdir(source, { recursive: true });
  const standalone = pathToFileURL(`${source}/`);
  for (const file of ['package.json', 'package-lock.json', 'index.ts', 'LICENSE']) {
    await copyFile(new URL(file, root), new URL(file, standalone));
  }
  await assert.rejects(readFile(new URL('../../LICENSE', standalone)), { code: 'ENOENT' });
  // Exercise the same metadata checks directly, never recursively run node:test.
  await checkReleaseMetadata(standalone);

  const license = await read('LICENSE');
  const paragraphs = license.trimEnd().split('\n\n');
  const damaged = [
    'MIT License\n',
    license.replace('Copyright (c) 2026 Orbit Labs contributors', 'Copyright (c) 2026 Someone else'),
    ...paragraphs.map((_, removed) => paragraphs.filter((_, index) => index !== removed).join('\n\n') + '\n'),
    license.replace('AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\n', ''),
    `${license}\nAdditional restrictions.\n`,
  ];
  for (const notice of damaged) {
    assert.notEqual(notice, license, 'Each negative fixture must alter the notice');
    await writeFile(new URL('LICENSE', standalone), notice);
    await assert.rejects(checkReleaseMetadata(standalone), {
      code: 'ERR_ASSERTION', message: /Keep the complete MIT notice in the package/,
    });
  }
  await rm(new URL('LICENSE', standalone));
  await assert.rejects(checkReleaseMetadata(standalone), { code: 'ENOENT' });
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
    assert.ok(text.includes('[MIT](LICENSE)'));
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
