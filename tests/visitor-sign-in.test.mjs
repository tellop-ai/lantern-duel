/**
 * A visitor of this app online who signs in with Tellop, and the AI they may pay for.
 *
 * - `currentPerson()` hands on what the host says about the visitor's sign-in (`signedIn`, `pays`,
 *   `familyName`, `email`), and refuses any other shape rather than guess: a visitor is never made
 *   "signed in", never made to pay, and never given someone's address by a malformed or forged answer.
 * - The app sends nothing about who pays for AI, so nothing it writes can change it.
 * - Tellop's refusals for a visitor have their own words: `sign-in-needed` asks the visitor to sign in
 *   (again, when their sign-in ended), `visitor-day-limit` is the visitor's own day limit.
 *
 * Every check calls the real helpers against stand-in doors; nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import process from 'node:process';
import { afterEach, test } from 'node:test';

process.chdir(path.join(import.meta.dirname, '..'));

const { PAYERS, currentPerson } = await import('../lib/data/person.js');
const { SIGN_IN, SIGN_OUT } = await import('../lib/door.js');
const { DataError } = await import('../lib/data/refusal.js');
const { AiProblem, askAI, streamAI } = await import('../lib/ai.js');
const { aiProblemWords } = await import('../lib/ai-words.js');
const { MESSAGES } = await import('../lib/i18n/index.js');

const PERSON = Symbol.for('tellop.person');
const AI = Symbol.for('tellop.ai');
const priorFlag = process.env.TELLOP_INTERNAL_RECORDS;
const priorFetch = globalThis.fetch;
const priorZone = process.env.TZ;
const priorNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

afterEach(() => {
  delete globalThis[PERSON];
  delete globalThis[AI];
  if (priorFlag === undefined) delete process.env.TELLOP_INTERNAL_RECORDS;
  else process.env.TELLOP_INTERNAL_RECORDS = priorFlag;
  globalThis.fetch = priorFetch;
  if (priorZone === undefined) delete process.env.TZ;
  else process.env.TZ = priorZone;
  if (priorNavigator === undefined) delete globalThis.navigator;
  else Object.defineProperty(globalThis, 'navigator', priorNavigator);
});

const ID = 'p_abcdefghijklmnopqrstuv';
const VISITOR = Object.freeze({ id: ID, name: 'Deniz', role: 'member', signedIn: true, pays: 'visitor', familyName: 'Kaya', email: 'deniz@example.com' });
const refused = (error) => error instanceof DataError && error.messageKey === 'error.storageUnreadable';

function hostSays(answer) {
  process.env.TELLOP_INTERNAL_RECORDS = '1';
  globalThis[PERSON] = async () => answer;
}

test('Tellop’s own sign-in and sign-out paths at the door', () => {
  assert.equal(SIGN_IN, '/.tellop/door/sign-in');
  assert.equal(SIGN_OUT, '/.tellop/door/sign-out');
  assert.deepEqual(PAYERS, ['owner', 'visitor']);
});

test('a signed-in visitor is handed on as the host says, and a visitor who has not signed in has no name of the account', async () => {
  hostSays(VISITOR);
  assert.deepEqual(await currentPerson(), { ...VISITOR, preview: false });
  for (const pays of ['owner', null]) {
    hostSays({ ...VISITOR, signedIn: false, pays, familyName: null, email: null, name: null });
    assert.deepEqual(await currentPerson(), { id: ID, name: null, role: 'member', preview: false, signedIn: false, pays, familyName: null, email: null });
  }
  // A family name joined as Persian writes it (a zero-width non-joiner) is a name, not a trick.
  hostSays({ ...VISITOR, familyName: 'می\u200Cخواهم' });
  assert.equal((await currentPerson()).familyName, 'می\u200Cخواهم');
  // The owner pays for a signed-in visitor's AI when the owner chose to; an account without a family name gives none.
  hostSays({ ...VISITOR, pays: 'owner', familyName: null });
  assert.equal((await currentPerson()).pays, 'owner');
  assert.equal((await currentPerson()).familyName, null);
  // A host that says nothing of sign-in (the computer, an older door) leaves it as not for this person.
  hostSays({ id: ID, name: 'Deniz', role: 'viewer' });
  assert.deepEqual(await currentPerson(), { id: ID, name: 'Deniz', role: 'viewer', preview: false, signedIn: null, pays: null, familyName: null, email: null });
});

test('the edges: a family name of 64 characters and an address of 254 pass, one more of either is refused', async () => {
  const address = (length) => `${'a'.repeat(length - '@example.com'.length)}@example.com`;
  hostSays({ ...VISITOR, familyName: 'ş'.repeat(64), email: address(254) });
  const person = await currentPerson();
  assert.equal(person.familyName, 'ş'.repeat(64));
  assert.equal(person.email.length, 254);
  for (const answer of [{ ...VISITOR, familyName: 'ş'.repeat(65) }, { ...VISITOR, email: address(255) }]) {
    hostSays(answer);
    await assert.rejects(() => currentPerson(), refused, JSON.stringify(answer).slice(0, 80));
  }
  hostSays({ ...VISITOR, email: address(253) });
  assert.equal((await currentPerson()).email.length, 253);
});

test('a forged or malformed sign-in is refused, never guessed', async () => {
  for (const answer of [
    // Signed in only as a yes or a no; a word, a number or nothing is not one.
    { ...VISITOR, signedIn: 'true' },
    { ...VISITOR, signedIn: 1 },
    { ...VISITOR, signedIn: null },
    { ...VISITOR, signedIn: undefined },
    // All four together, or none.
    (({ email, ...rest }) => rest)(VISITOR),
    (({ pays, familyName, email, ...rest }) => rest)(VISITOR),
    { id: ID, name: 'Deniz', role: 'member', signedIn: false },
    // Only a signed-in visitor pays for their own AI, and only the two payers exist.
    { ...VISITOR, signedIn: false, familyName: null, email: null },
    { ...VISITOR, pays: 'team' },
    { ...VISITOR, pays: 'Visitor' },
    { ...VISITOR, pays: '' },
    // A visitor who has not signed in has no account's name or address.
    { ...VISITOR, signedIn: false, pays: 'owner', email: null },
    { ...VISITOR, signedIn: false, pays: 'owner', familyName: null },
    // The owner never signs in as a visitor, on the computer or online, nor while looking as a Member.
    { id: 'owner', name: 'Ayşe', role: 'owner', signedIn: false, pays: null, familyName: null, email: null },
    { id: 'owner', name: 'Ayşe', role: 'owner', signedIn: true, pays: 'owner', familyName: 'Yılmaz', email: 'ayse@example.com' },
    { id: 'owner', name: 'Ayşe', role: 'member', preview: true, signedIn: true, pays: 'visitor', familyName: 'Yılmaz', email: 'ayse@example.com' },
    // An address is text with one @ and something on each side, and no space or control character.
    { ...VISITOR, email: 'deniz.example.com' },
    { ...VISITOR, email: 'deniz@@example.com' },
    { ...VISITOR, email: 'deniz@example@com' },
    { ...VISITOR, email: '@example.com' },
    { ...VISITOR, email: 'deniz@' },
    { ...VISITOR, email: 'deniz kaya@example.com' },
    { ...VISITOR, email: 'deniz@example.com\nBcc: x@example.com' },
    { ...VISITOR, email: 'deniz@exa\u0000mple.com' },
    { ...VISITOR, email: '' },
    { ...VISITOR, email: ['deniz@example.com'] },
    { ...VISITOR, email: 'deniz\u202E@example.com' },
    { ...VISITOR, email: 'deniz\u200B@example.com' },
    { ...VISITOR, email: '\uD800@example.com' },
    { ...VISITOR, familyName: '   ' },
    { ...VISITOR, familyName: 7 },
    { ...VISITOR, familyName: 'Kaya\n' },
    { ...VISITOR, familyName: 'Ka\u0000ya' },
    { ...VISITOR, familyName: '\u202Eayak' },
    { ...VISITOR, familyName: 'Kaya\uDC00' },
    // Nothing more: never the sign-in's own value, a key, the account or its allowance.
    { ...VISITOR, grant: 'vg_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' },
    { ...VISITOR, token: 'x' },
    { ...VISITOR, accountId: 'acc_1' },
    { ...VISITOR, allowance: 6.55 },
  ]) {
    hostSays(answer);
    await assert.rejects(() => currentPerson(), refused, JSON.stringify(answer).slice(0, 120));
  }
});

test('the request cannot name the visitor: an argument, a header or a cookie changes nothing', async () => {
  hostSays({ id: ID, name: 'Deniz', role: 'viewer', signedIn: false, pays: null, familyName: null, email: null });
  const person = await currentPerson();
  const forged = { ...VISITOR, headers: { 'x-tellop-person': ID, cookie: 'tellop_pass=x' } };
  assert.deepEqual(await currentPerson(forged), person);
  assert.equal(person.signedIn, false);
  assert.equal(person.email, null);
});

/** Tellop's AI door, answering every call with `answer()`; the calls it saw are kept. */
function insideTellopAi(answer) {
  process.env.TELLOP_INTERNAL_RECORDS = '1';
  globalThis[AI] = Object.freeze({ host: 'ai.tellop.invalid' });
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return answer(); };
  return calls;
}

const ASKED = { level: 'quick', messages: [{ role: 'user', content: 'Merhaba' }] };
/** 2026-10-29T00:00:00Z, a UTC midnight. */
const DAY_END = 1_793_232_000;
const tellopRefusal = (code, status, extra = {}) => () => new Response(JSON.stringify({ error: { type: 'tellop', code, ...extra } }), { status });
const failureOf = (promise) => promise.then(() => assert.fail('answered'), (error) => error);

async function streamFailure() {
  for await (const words of streamAI(ASKED)) assert.fail(`streamed ${words}`);
  assert.fail('the stream ended without a failure');
}

test('a visitor who must sign in, or sign in again when their sign-in ended, is asked to, once, with the sign-in words', async () => {
  for (const ask of [() => askAI(ASKED), streamFailure]) {
    const calls = insideTellopAi(tellopRefusal('sign-in-needed', 401));
    const problem = await failureOf(ask());
    assert.ok(problem instanceof AiProblem);
    assert.equal(problem.code, 'sign-in-needed');
    assert.equal(problem.state, 'signInToUse');
    assert.equal(problem.wordsKey, 'ai.signInToUse');
    assert.equal(problem.limit, undefined);
    // Never tried again by itself: the visitor signs in first.
    assert.equal(calls.length, 1);
    for (const locale of ['en', 'tr']) {
      assert.equal(aiProblemWords(problem, locale), MESSAGES[locale]['ai.signInToUse'], locale);
      assert.notEqual(MESSAGES[locale]['ai.signInToUse'], MESSAGES[locale]['ai.unavailable'], locale);
      assert.notEqual(MESSAGES[locale]['ai.signInToUse'], MESSAGES[locale]['ai.signedOut'], locale);
    }
  }
  // The same refusal inside a stream that has begun.
  insideTellopAi(() => new Response(`data: ${JSON.stringify({ error: { type: 'tellop', code: 'sign-in-needed' } })}\n\n`, { status: 200 }));
  assert.equal((await failureOf(streamFailure())).wordsKey, 'ai.signInToUse');
  // A reason that is not text is no reason, in a stream as in an answer.
  for (const code of [['sign-in-needed'], { toString: () => 'sign-in-needed' }]) {
    insideTellopAi(() => new Response(`data: ${JSON.stringify({ error: { type: 'tellop', code } })}\n\n`, { status: 200 }));
    assert.equal((await failureOf(streamFailure())).wordsKey, 'ai.unavailable', JSON.stringify(code));
    insideTellopAi(() => new Response(JSON.stringify({ error: { type: 'tellop', code } }), { status: 401 }));
    assert.notEqual((await failureOf(askAI(ASKED))).wordsKey, 'ai.signInToUse', JSON.stringify(code));
  }
});

test('the visitor’s own day limit reads as theirs, with its renewal time; the app’s day limit, which the owner pays, as the app’s', async () => {
  process.env.TZ = 'Europe/Istanbul';
  insideTellopAi(tellopRefusal('visitor-day-limit', 429, { period_end: DAY_END }));
  const own = await failureOf(askAI(ASKED));
  assert.equal(own.state, 'personDailyLimit');
  assert.equal(own.wordsKey, 'ai.personDailyLimit');
  assert.equal(own.limit, 'person');
  assert.equal(own.periodEnd, DAY_END);
  assert.equal(aiProblemWords(own, 'tr'), MESSAGES.tr['ai.personDailyLimitAt'].replace('{time}', '03:00’te'));
  // Whatever `limit` a refusal of the visitor's own limit carries, it stays theirs.
  insideTellopAi(tellopRefusal('visitor-day-limit', 429, { period_end: DAY_END, limit: 'app' }));
  assert.equal((await failureOf(askAI(ASKED))).wordsKey, 'ai.personDailyLimit');
  insideTellopAi(tellopRefusal('dailyLimit', 429, { period_end: DAY_END, limit: 'app' }));
  const app = await failureOf(askAI(ASKED));
  assert.equal(app.wordsKey, 'ai.dailyLimit');
  assert.equal(app.limit, 'app');
  // A visitor's used-up allowance online (the app's server runs in workerd) has the allowance's words, never
  // the Mac's "open Tellop" ones.
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Cloudflare-Workers' }, configurable: true, writable: true });
  insideTellopAi(tellopRefusal('meter-exhausted', 402, { period_end: DAY_END }));
  assert.equal((await failureOf(askAI(ASKED))).wordsKey, 'ai.allowance');
});

test('a reason the kit does not know stays “not available”, even when it looks like a sign-in', async () => {
  for (const code of ['grant-ended', 'Sign-in-needed', 'sign-in-needed ', 'signInToUse', 'visitor-day-limit-x', 'visitor', '__proto__', 'toString']) {
    insideTellopAi(tellopRefusal(code, 403));
    const problem = await failureOf(askAI(ASKED));
    assert.equal(problem.state, 'unavailable', code);
    assert.equal(problem.wordsKey, 'ai.unavailable', code);
  }
});

test('the app cannot choose who pays: it sends no payer, sign-in, person or key, whatever it passes', async () => {
  const calls = insideTellopAi(() => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Tamam' }, finish_reason: 'stop' }] }), { status: 200 }));
  hostSays(VISITOR);
  const answer = await askAI({
    ...ASKED,
    payer: 'visitor', pays: 'owner', grant: 'vg_forged', person: ID, email: VISITOR.email,
    headers: { authorization: 'Bearer forged', 'x-tellop-person': ID, 'x-tellop-payer': 'owner', cookie: 'tellop_pass=x' },
  });
  assert.equal(answer.text, 'Tamam');
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, 'http://ai.tellop.invalid/v1/chat/completions');
  assert.deepEqual(Object.keys(init.headers).sort(), ['content-type', 'x-tellop-level']);
  const body = JSON.parse(init.body);
  assert.deepEqual(Object.keys(body).sort(), ['messages', 'stream']);
  for (const word of ['vg_forged', 'Bearer', 'x-tellop-person', ID, VISITOR.email, 'payer']) assert.equal(init.body.includes(word), false, word);
});
