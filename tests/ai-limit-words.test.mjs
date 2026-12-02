/**
 * A day limit's words: whose limit it was, and when it renews, in the visitor's own clock.
 *
 * - Online, the host says which day limit refused a call (`limit`: `person` or `app`) beside the code
 *   `dailyLimit`. The person's own limit has its own words; the app's, an unknown `limit` and none at all
 *   (a Mac app's refusal, an older Tellop) keep the app's. Any code the kit does not know stays
 *   "not available", as before.
 * - `aiProblemWords` (`lib/ai-words.js`) adds the time the limit renews, written in the clock of the
 *   computer it runs on (the page's, so the visitor's), with Turkish's ending for that time.
 *
 * Every check calls the real `askAI`, `streamAI` and `aiProblemWords` against a stand-in door; nothing
 * here reaches the network. The words come from this app's own files, which it may change: only the
 * languages it carries are checked, and English and Turkish, which every app carries.
 */

import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, afterEach, test } from 'node:test';
import { pathToFileURL } from 'node:url';

process.chdir(path.join(import.meta.dirname, '..'));

const { AiProblem, askAI, streamAI } = await import('../lib/ai.js');
const { aiProblemWords } = await import('../lib/ai-words.js');
const { LOCALES, MESSAGES } = await import('../lib/i18n/index.js');

const AI = Symbol.for('tellop.ai');
const priorFlag = process.env.TELLOP_INTERNAL_RECORDS;
const priorFetch = globalThis.fetch;
const priorZone = process.env.TZ;
const priorNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

afterEach(() => {
  delete globalThis[AI];
  if (priorFlag === undefined) delete process.env.TELLOP_INTERNAL_RECORDS;
  else process.env.TELLOP_INTERNAL_RECORDS = priorFlag;
  globalThis.fetch = priorFetch;
  if (priorZone === undefined) delete process.env.TZ;
  else process.env.TZ = priorZone;
  if (priorNavigator === undefined) delete globalThis.navigator;
  else Object.defineProperty(globalThis, 'navigator', priorNavigator);
});

const ASKED = { level: 'quick', messages: [{ role: 'user', content: 'Hello' }] };
/** 2026-10-29T00:00:00Z, a UTC midnight, as the host sends it. */
const DAY_END = 1_793_232_000;
const DAY_KEYS = ['ai.dailyLimit', 'ai.dailyLimitAt', 'ai.personDailyLimit', 'ai.personDailyLimitAt'];
/** A day limit's words with its time, as this app's own file writes them. */
const timed = (locale, key, time) => MESSAGES[locale][`${key}At`].replace('{time}', time);

function insideTellopAi(answer) {
  process.env.TELLOP_INTERNAL_RECORDS = '1';
  globalThis[AI] = Object.freeze({ host: 'ai.tellop.invalid' });
  globalThis.fetch = async () => answer();
}

/** The host's day-limit refusal, as the AI service writes it, with `limit` only when given. */
function dayRefusal(limit) {
  const error = { type: 'tellop', code: 'dailyLimit', period_end: DAY_END, ...(limit === undefined ? {} : { limit }) };
  return () => new Response(JSON.stringify({ error }), { status: 429 });
}

test('a day limit says whose: the person’s own words for person, the app’s for app, for none and for anything else', async () => {
  for (const [limit, wordsKey, whose] of [
    ['person', 'ai.personDailyLimit', 'person'],
    ['app', 'ai.dailyLimit', 'app'],
    [undefined, 'ai.dailyLimit', 'app'],
    ['team', 'ai.dailyLimit', 'app'],
    ['Person', 'ai.dailyLimit', 'app'],
    [1, 'ai.dailyLimit', 'app'],
  ]) {
    insideTellopAi(dayRefusal(limit));
    const refused = await askAI(ASKED).then(() => assert.fail('answered'), (error) => error);
    assert.ok(refused instanceof AiProblem, String(limit));
    assert.equal(refused.code, 'dailyLimit');
    assert.equal(refused.wordsKey, wordsKey, `limit ${String(limit)}`);
    assert.equal(refused.state, whose === 'person' ? 'personDailyLimit' : 'dailyLimit', `limit ${String(limit)}`);
    assert.equal(refused.limit, whose, `limit ${String(limit)}`);
    assert.equal(refused.periodEnd, DAY_END);
  }
});

test('a person’s day limit met after the first words ends the stream with the person’s words', async () => {
  insideTellopAi(() => new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content: 'Hi' } }] })}\n\n` +
    `data: ${JSON.stringify({ error: { type: 'tellop', code: 'dailyLimit', period_end: DAY_END, limit: 'person' } })}\n\n`,
    { status: 200 }));
  const words = [];
  const refused = await (async () => { for await (const part of streamAI(ASKED)) words.push(part); })()
    .then(() => assert.fail('ended without the refusal'), (error) => error);
  assert.deepEqual(words, ['Hi']);
  assert.equal(refused.wordsKey, 'ai.personDailyLimit');
  assert.equal(refused.limit, 'person');
  assert.equal(refused.periodEnd, DAY_END);
});

test('only a day limit has a whose: an unknown code with limit person stays not available, and other codes have none', async () => {
  insideTellopAi(() => new Response(JSON.stringify({ error: { type: 'tellop', code: 'personDailyLimit', limit: 'person' } }), { status: 429 }));
  const unknown = await askAI(ASKED).then(() => assert.fail('answered'), (error) => error);
  assert.equal(unknown.state, 'unavailable');
  assert.equal(unknown.wordsKey, 'ai.unavailable');
  assert.equal(unknown.limit, undefined);
  const allowance = new AiProblem('meter-exhausted', DAY_END, 'person');
  assert.equal(allowance.wordsKey, 'ai.allowance');
  assert.equal(allowance.limit, undefined);
});

test('each language the app carries says the two limits apart, with its time only where it says when', () => {
  for (const locale of ['en', 'tr']) for (const key of DAY_KEYS) assert.equal(typeof MESSAGES[locale]?.[key], 'string', `${locale} ${key} is missing`);
  for (const locale of Object.keys(MESSAGES).filter((code) => LOCALES.includes(code))) {
    const words = MESSAGES[locale];
    for (const plain of ['ai.dailyLimit', 'ai.personDailyLimit']) {
      if (Object.hasOwn(words, plain)) assert.doesNotMatch(words[plain], /\{/u, `${locale} ${plain}`);
      if (!Object.hasOwn(words, `${plain}At`)) continue;
      assert.deepEqual([...words[`${plain}At`].matchAll(/\{(\w+)\}/gu)].map((match) => match[1]), ['time'], `${locale} ${plain}At`);
    }
    if (Object.hasOwn(words, 'ai.dailyLimit') && Object.hasOwn(words, 'ai.personDailyLimit')) {
      assert.notEqual(words['ai.dailyLimit'], words['ai.personDailyLimit'], `${locale}: the two limits read the same`);
    }
  }
  assert.notEqual(MESSAGES.en['ai.dailyLimit'], MESSAGES.en['ai.unavailable']);
});

test('the two lines, in a visitor’s clock in Türkiye (UTC+3)', () => {
  process.env.TZ = 'Europe/Istanbul';
  assert.equal(aiProblemWords({ wordsKey: 'ai.personDailyLimit', periodEnd: DAY_END }, 'tr'), timed('tr', 'ai.personDailyLimit', '03:00’te'));
  assert.equal(aiProblemWords({ wordsKey: 'ai.dailyLimit', periodEnd: DAY_END }, 'tr'), timed('tr', 'ai.dailyLimit', '03:00’te'));
  assert.equal(aiProblemWords(new AiProblem('dailyLimit', DAY_END, 'person'), 'en'), timed('en', 'ai.personDailyLimit', '3:00 AM'));
  assert.equal(aiProblemWords(new AiProblem('dailyLimit', DAY_END), 'en'), timed('en', 'ai.dailyLimit', '3:00 AM'));
});

test('the same refusal reads in each visitor’s own clock', () => {
  for (const [zone, tr, en] of [
    ['Asia/Kolkata', '05:30’da', '5:30 AM'],
    ['Asia/Kathmandu', '05:45’te', '5:45 AM'],
    ['America/New_York', '20:00’de', '8:00 PM'],
    ['Europe/Madrid', '01:00’de', '1:00 AM'],
    ['UTC', '00:00’da', '12:00 AM'],
  ]) {
    process.env.TZ = zone;
    assert.equal(aiProblemWords({ wordsKey: 'ai.dailyLimit', periodEnd: DAY_END }, 'tr'), timed('tr', 'ai.dailyLimit', tr), zone);
    assert.equal(aiProblemWords({ wordsKey: 'ai.personDailyLimit', periodEnd: DAY_END }, 'en'), timed('en', 'ai.personDailyLimit', en), zone);
  }
});

test('Turkish takes the ending of the last number read aloud, for every digit and every tens', () => {
  process.env.TZ = 'UTC';
  const at = (hour, minute) => aiProblemWords({ wordsKey: 'ai.dailyLimit', periodEnd: Date.UTC(2026, 9, 29, hour, minute) / 1000 }, 'tr');
  for (const [hour, minute, read] of [
    [0, 0, '00:00’da'], [1, 0, '01:00’de'], [2, 0, '02:00’de'], [3, 0, '03:00’te'], [4, 0, '04:00’te'],
    [5, 0, '05:00’te'], [6, 0, '06:00’da'], [7, 0, '07:00’de'], [8, 0, '08:00’de'], [9, 0, '09:00’da'],
    [10, 0, '10:00’da'], [11, 0, '11:00’de'], [12, 0, '12:00’de'], [13, 0, '13:00’te'], [16, 0, '16:00’da'],
    [19, 0, '19:00’da'], [20, 0, '20:00’de'], [21, 0, '21:00’de'], [23, 0, '23:00’te'],
    [3, 1, '03:01’de'], [3, 9, '03:09’da'], [3, 10, '03:10’da'], [3, 15, '03:15’te'], [3, 20, '03:20’de'],
    [3, 30, '03:30’da'], [3, 40, '03:40’ta'], [3, 45, '03:45’te'], [3, 50, '03:50’de'], [3, 59, '03:59’da'],
  ]) assert.equal(at(hour, minute), timed('tr', 'ai.dailyLimit', read), `${hour}:${minute}`);
});

test('without a usable renewal time the words stand alone, and other failures never gain a time', () => {
  process.env.TZ = 'Europe/Istanbul';
  for (const periodEnd of [undefined, null, 0, -1, 1.5, '1793232000', Number.MAX_SAFE_INTEGER, Number.NaN]) {
    assert.equal(aiProblemWords({ wordsKey: 'ai.personDailyLimit', periodEnd }, 'tr'), MESSAGES.tr['ai.personDailyLimit'], String(periodEnd));
    assert.equal(aiProblemWords({ wordsKey: 'ai.dailyLimit', periodEnd }, 'en'), MESSAGES.en['ai.dailyLimit'], String(periodEnd));
  }
  assert.equal(aiProblemWords({ wordsKey: 'ai.allowance', periodEnd: DAY_END }, 'en'), MESSAGES.en['ai.allowance']);
  assert.equal(aiProblemWords(new AiProblem('no-such-code', DAY_END), 'tr'), MESSAGES.tr['ai.unavailable']);
  assert.equal(aiProblemWords(undefined, 'en'), MESSAGES.en['ai.unavailable']);
});

test('online the server never writes its own clock (UTC) as the visitor’s: there the words stand without a time', () => {
  process.env.TZ = 'UTC';
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Cloudflare-Workers' }, configurable: true, writable: true });
  assert.equal(aiProblemWords({ wordsKey: 'ai.personDailyLimit', periodEnd: DAY_END }, 'tr'), MESSAGES.tr['ai.personDailyLimit']);
  assert.equal(aiProblemWords({ wordsKey: 'ai.dailyLimit', periodEnd: DAY_END }, 'en'), MESSAGES.en['ai.dailyLimit']);
  // A browser is not that server: the same call there gives the time.
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0' }, configurable: true, writable: true });
  assert.equal(aiProblemWords({ wordsKey: 'ai.dailyLimit', periodEnd: DAY_END }, 'en'), timed('en', 'ai.dailyLimit', '12:00 AM'));
});

test('a language file without the timed words keeps its own words untimed (never an English sentence with a Turkish ending); one with neither shows English, timed', async () => {
  // A small app of its own: the kit's real lib/i18n, lib/format.js and lib/ai-words.js, with the word files named here.
  const root = mkdtempSync(path.join(tmpdir(), 'kit-limit-words-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const kit = JSON.parse(readFileSync('package.json', 'utf8'));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ type: kit.type, imports: kit.imports }));
  mkdirSync(path.join(root, 'lib', 'i18n', 'locales'), { recursive: true });
  for (const file of ['ai-words.js', 'format.js', 'i18n/index.js', 'i18n/language.node.js', 'i18n/language.browser.js', 'i18n/language-loader.cjs', 'i18n/locales/en.json']) {
    copyFileSync(path.join('lib', file), path.join(root, 'lib', file));
  }
  const SPANISH_OWN = 'Tu límite de IA para hoy se agotó.';
  const { 'ai.dailyLimitAt': _timed, ...turkish } = MESSAGES.tr;
  writeFileSync(path.join(root, 'lib', 'i18n', 'locales', 'tr.json'), JSON.stringify(turkish));
  writeFileSync(path.join(root, 'lib', 'i18n', 'locales', 'es.json'), JSON.stringify({ 'ai.personDailyLimit': SPANISH_OWN }));
  writeFileSync(path.join(root, 'lib', 'i18n', 'language.json'), JSON.stringify({ language: 'tr' }));
  const partial = await import(pathToFileURL(path.join(root, 'lib', 'ai-words.js')).href);
  process.env.TZ = 'Europe/Istanbul';
  assert.equal(partial.aiProblemWords({ wordsKey: 'ai.dailyLimit', periodEnd: DAY_END }, 'tr'), MESSAGES.tr['ai.dailyLimit']);
  assert.equal(partial.aiProblemWords({ wordsKey: 'ai.personDailyLimit', periodEnd: DAY_END }, 'tr'), MESSAGES.tr['ai.personDailyLimitAt'].replace('{time}', '03:00’te'));
  assert.equal(partial.aiProblemWords({ wordsKey: 'ai.personDailyLimit', periodEnd: DAY_END }, 'es'), SPANISH_OWN);
  // A language the app has no file for (Korean here) gets the English words with an English time, never 오전 3:00.
  assert.equal(partial.aiProblemWords({ wordsKey: 'ai.dailyLimit', periodEnd: DAY_END }, 'ko'), timed('en', 'ai.dailyLimit', '3:00 AM'));
  // A file with neither of the day limit's words shows the English ones, with the time.
  assert.equal(partial.aiProblemWords({ wordsKey: 'ai.dailyLimit', periodEnd: DAY_END }, 'es'), timed('en', 'ai.dailyLimit', '3:00 AM'));
});
