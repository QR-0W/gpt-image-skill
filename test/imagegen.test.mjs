// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  loadConfig,
  normalizeBaseUrl,
  normalizeSize,
  parseCliArgs,
  redactSecrets,
  resolveRefineSource,
  resolveSharedOptions,
  saveSessionTurn,
} from '../skill/scripts/imagegen.mjs';

test('normalizeBaseUrl appends /v1 only when path is bare', () => {
  assert.equal(normalizeBaseUrl('https://203.0.113.10'), 'https://203.0.113.10/v1');
  assert.equal(normalizeBaseUrl('https://203.0.113.10/'), 'https://203.0.113.10/v1');
  assert.equal(normalizeBaseUrl('https://203.0.113.10/v1/'), 'https://203.0.113.10/v1');
  assert.throws(() => normalizeBaseUrl('ftp://bad.example.com'));
});

test('normalizeSize resolves shorthand aliases and explicit WxH', () => {
  assert.equal(normalizeSize('1k'), '1024x1024');
  assert.equal(normalizeSize('landscape'), '1536x1024');
  assert.equal(normalizeSize('4k-wide'), '3840x2160');
  assert.equal(normalizeSize('1280x720'), '1280x720');
  assert.throws(() => normalizeSize('huge'));
});

test('resolveSharedOptions ignores dirty/empty optional params and catches real conflicts', () => {
  const cfg = { defaultModel: 'gpt-image-2.6-flare' };
  const gen = resolveSharedOptions(
    {
      format: 'png',
      'frame-count': '2',
      'frame-duration-ms': '20',
      compression: '0',
      mask: '',
      markup: '   ',
      n: '0',
    },
    cfg,
    'generate'
  );
  assert.equal(gen.frame_count, undefined);
  assert.equal(gen.frame_duration_ms, undefined);
  assert.equal(gen.output_compression, undefined);
  assert.equal(gen.mask, undefined);
  assert.equal(gen.markup, undefined);
  assert.equal(gen.n, undefined);

  assert.throws(
    () => resolveSharedOptions({ mask: 'a.png', markup: 'b.png' }, cfg, 'edit'),
    /cannot be combined/
  );
  assert.throws(
    () => resolveSharedOptions({ background: 'transparent', format: 'jpeg' }, cfg, 'generate'),
    /transparent/
  );
});

test('parseCliArgs collects repeated --in and --ref flags cleanly', () => {
  const parsed = parseCliArgs([
    'edit',
    '--in',
    'a.png',
    '--in',
    'b.png',
    '--in',
    '',
    '--prompt=hello world',
    '--overwrite',
  ]);
  assert.equal(parsed.command, 'edit');
  assert.deepEqual(parsed.flags.in, ['a.png', 'b.png']);
  assert.equal(parsed.flags.prompt, 'hello world');
  assert.equal(parsed.flags.overwrite, true);
});

test('config precedence: cli > env > config.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-cfg-'));
  const cfgPath = path.join(tmp, 'config.json');
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      api_key: 'sk-file-key-123456',
      base_url: 'https://file.example.com/v1',
      output_dir: path.join(tmp, 'out'),
    })
  );

  const fromFile = loadConfig({}, { IMAGEGEN_CONFIG: cfgPath });
  assert.equal(fromFile.apiKey, 'sk-file-key-123456');
  assert.equal(fromFile.baseUrl, 'https://file.example.com/v1');

  const fromEnv = loadConfig(
    {},
    {
      IMAGEGEN_CONFIG: cfgPath,
      OPENAI_API_KEY: 'sk-env-key-999999',
      OPENAI_BASE_URL: 'https://env.example.com',
    }
  );
  assert.equal(fromEnv.apiKey, 'sk-env-key-999999');
  assert.equal(fromEnv.baseUrl, 'https://env.example.com/v1');

  const fromCli = loadConfig(
    { baseUrl: 'https://cli.example.com/v1' },
    { IMAGEGEN_CONFIG: cfgPath, OPENAI_BASE_URL: 'https://env.example.com' }
  );
  assert.equal(fromCli.baseUrl, 'https://cli.example.com/v1');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('session versioning and refine --last / --from branching', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-sess-'));
  const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

  const t1 = await saveSessionTurn({
    outputDir: tmp,
    sessionId: 'clay-test',
    mode: 'edit',
    parentVersion: null,
    inputImages: ['src.jpg'],
    model: 'gpt-image-2.6-sunburst',
    prompt: 'paint clay',
    options: { effectiveFormat: 'png', size: '1024x1024', quality: 'medium' },
    buffers: [fakePng],
    revisedPrompts: [],
    usage: null,
    elapsedSeconds: 12.3,
    copyOut: null,
    overwrite: false,
  });
  assert.equal(t1.turn.version, 'v1');
  assert.ok(fs.existsSync(t1.turn.files[0].path));

  const srcLatest = resolveRefineSource(tmp, { useLast: true });
  assert.equal(srcLatest.sessionId, 'clay-test');
  assert.equal(srcLatest.parentVersion, 'v1');
  assert.equal(srcLatest.inheritedModel, 'gpt-image-2.6-sunburst');

  const t2 = await saveSessionTurn({
    outputDir: tmp,
    sessionId: srcLatest.sessionId,
    mode: 'refine',
    parentVersion: srcLatest.parentVersion,
    inputImages: [srcLatest.sourceImage],
    model: srcLatest.inheritedModel,
    prompt: 'change lighting',
    options: { effectiveFormat: 'png', size: '1024x1024', quality: 'medium' },
    buffers: [fakePng],
    revisedPrompts: [],
    usage: null,
    elapsedSeconds: 14.1,
    copyOut: null,
    overwrite: false,
  });
  assert.equal(t2.turn.version, 'v2');

  const branchV1 = resolveRefineSource(tmp, { sessionId: 'clay-test', fromVersion: 'v1' });
  assert.equal(branchV1.parentVersion, 'v1');
  assert.equal(branchV1.sourceImage, t1.turn.files[0].path);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('redactSecrets strips explicit secret and sk- tokens', () => {
  const out = redactSecrets('failed with sk-abcdefgh123456 and mysecretvalue', 'mysecretvalue');
  assert.ok(!out.includes('sk-abcdefgh123456'));
  assert.ok(!out.includes('mysecretvalue'));
});
