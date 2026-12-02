import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { speak } from '../lib/ai.js';

const NAMES = ['female-1', 'female-2', 'female-3', 'female-4', 'male-1', 'male-2', 'male-3', 'male-4', 'neutral-1'];
const EARLIER = { alloy: 'neutral-1', echo: 'male-1', fable: 'male-3', nova: 'female-1', onyx: 'male-2', shimmer: 'female-2' };
const REFUSED = ['coral', 'ash', 'Female-1', 'female-5', 'male', ' nova', 'constructor', '__proto__', 'toString', '', 42, null, ['female-1']];

test('inside Tellop: a voice name is sent as Tellop\'s own name, an earlier name as the name it sounds like', async () => {
  const oldFetch = globalThis.fetch;
  const oldFlag = process.env.TELLOP_INTERNAL_RECORDS;
  const mark = Symbol.for('tellop.ai'); const oldMark = globalThis[mark];
  process.env.TELLOP_INTERNAL_RECORDS = '1'; globalThis[mark] = true;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return Response.json({ file: 'c'.repeat(64), size: 100, kind: 'mp3', aiVoice: true });
    };
    for (const voice of NAMES) {
      await speak({ text: 'Hello', voice });
      assert.deepEqual(calls.at(-1), { url: 'http://ai.tellop.invalid/v1/tellop/speak', body: { text: 'Hello', voice } });
    }
    for (const [earlier, voice] of Object.entries(EARLIER)) {
      await speak({ text: 'Hello', voice: earlier });
      assert.deepEqual(calls.at(-1).body, { text: 'Hello', voice }, earlier);
    }
    await speak({ text: 'Hello' });
    assert.deepEqual(calls.at(-1).body, { text: 'Hello', voice: 'female-1' });
    const sent = calls.length;
    for (const voice of REFUSED) await assert.rejects(speak({ text: 'Hello', voice }), { code: 'request-invalid' }, JSON.stringify(voice));
    assert.equal(calls.length, sent);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldFlag === undefined) delete process.env.TELLOP_INTERNAL_RECORDS; else process.env.TELLOP_INTERNAL_RECORDS = oldFlag;
    if (oldMark === undefined) delete globalThis[mark]; else globalThis[mark] = oldMark;
  }
});

test('outside Tellop: each of Tellop\'s names becomes one OpenAI voice, and no Tellop name is sent', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tellop-kit-voice-'));
  const oldFetch = globalThis.fetch;
  const names = ['TELLOP_INTERNAL_RECORDS', 'APP_DATA_FILE', 'AI_BASE_URL'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  delete process.env.TELLOP_INTERNAL_RECORDS;
  process.env.APP_DATA_FILE = path.join(root, 'app.db'); process.env.AI_BASE_URL = 'https://test.invalid/v1';
  const sent = [];
  try {
    globalThis.fetch = async (url, init) => {
      sent.push({ url, body: JSON.parse(init.body) });
      return new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4]), { headers: { 'content-type': 'audio/mpeg' } });
    };
    for (const voice of [...NAMES, ...Object.keys(EARLIER)]) await speak({ text: 'Hello', voice });
    const voices = sent.map(call => call.body.voice);
    assert.ok(sent.every(call => call.url === 'https://test.invalid/v1/audio/speech'));
    assert.deepEqual(voices.slice(0, NAMES.length), ['nova', 'shimmer', 'coral', 'sage', 'echo', 'onyx', 'fable', 'ash', 'alloy']);
    // An earlier name keeps the very voice it named before.
    assert.deepEqual(voices.slice(NAMES.length), Object.keys(EARLIER));
    assert.ok(voices.every(voice => !NAMES.includes(voice)));
  } finally {
    globalThis.fetch = oldFetch;
    for (const name of names) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
    await rm(root, { recursive: true, force: true });
  }
});
