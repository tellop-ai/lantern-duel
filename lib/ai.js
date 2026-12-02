/**
 * AI for this app's server code (AGENTS.md rule 3a). Call it only from a route
 * handler or a server action, never from the page: it reads the server's
 * settings, and inside Tellop it works only while a request is being answered.
 *
 * - `askAI({ level, messages, ...options })` answers `{ text, message, finishReason }`.
 * - `streamAI({ level, messages, ...options })` yields the answer's words as they come.
 * - `picturePart(bytes, type)` puts a PNG or WebP picture in a message, for AI to read.
 * - `pictureFromPhotos({ files, prompt })` draws using one or two owned WebP reference copies.
 *   Each copy is at most 512 KiB and 1024 pixels a side. Keep originals separately.
 *   Use only on a press whose screen explains that these copies are sent to AI.
 * - `picture({ prompt })` draws a picture; `editPicture({ file, mask, prompt })` changes one this app drew
 *   (`mask`: PNG bytes the picture's size, 1536 by 1024, at most 48 KB, clear where it should change: draw it with
 *   hard edges, which keeps it small). Both answer a kept file, `{ file, size, kind, shows }`, as `keepFile` does
 *   (rule 6c): keep `file` in a field ending `File`.
 * - `transcribe({ file, language })` writes down a kept recording and answers `{ text }`. Record it in the page
 *   with `lib/recording.js`, whose note says how: AAC in MP4 only, at most 1.5 MiB (about four minutes).
 *   `language` is optional, the language spoken in it: `en`, `tr`, `es`, `de`, `fr`, `it`, `pt`, `ja`, `ko` or
 *   `zh`. Name it when the app knows it (a language lesson does); any other value is refused before anything is sent.
 *   A recording kept only to be written down goes right after, in a `finally`: `discardFile(file)` from
 *   `lib/data/files.js`, whose note says which files it removes (never one a record names).
 * - `speak({ text, voice })` reads `text` aloud in one of Tellop's nine voices: `female-1` to `female-4`,
 *   `male-1` to `male-4` and `neutral-1` (`female-1` when none is named). Each name keeps its sound for the whole
 *   app, whichever AI company Tellop uses, so give each person or part of the app its own name. It answers a kept
 *   MP3 like a picture, with `aiVoice` true. `text` is at most 4,096 characters: cut a longer text into
 *   paragraphs, one call each. A page that plays it says on the page, beside the player, that the voice is an AI
 *   voice. The six names of earlier versions (`alloy`, `echo`, `fable`, `nova`, `onyx`, `shimmer`) still work.
 * - Voice only on a press. Record only between the person's own start and stop presses, and read aloud only what
 *   a press asked for, never on its own. A page that records needs Tellop's "Use camera and devices" switch on for
 *   this app, and a store app names the `devices` need, with its reason, in its listing.
 *
 * Search by meaning comes in a later version: do not build it, and draw no button, field or page for it. Call
 * only the eight functions above; the one at the end of this file waits for that version.
 *
 * `level` is `quick`, `standard` or `best`: how much thought the action needs.
 * Never a model name: inside Tellop no request names a model, and the person may
 * move the whole app up or down a level. `messages` and the options are the
 * common chat request format (`max_tokens`, `temperature`, `top_p`, `stop`,
 * `seed`, `response_format`, `tools`, `tool_choice`, `parallel_tool_calls`).
 *
 * Inside Tellop the request goes to Tellop, with no key, on the person's
 * allowance. Outside Tellop it goes to `AI_BASE_URL` (for example
 * `https://api.openai.com/v1`) with `AI_API_KEY`, and names the model that
 * `AI_MODEL_QUICK`, `AI_MODEL_STANDARD` or `AI_MODEL_BEST` (else `AI_MODEL`)
 * gives for the level, or none (`AI_MODEL_PICTURE`, `AI_MODEL_TRANSCRIBE` and
 * `AI_MODEL_SPEECH` for the others, and a picture or a sound is kept in
 * `.data/files/`). No model name is ever written in this app's code.
 *
 * A failure throws `AiProblem`: `state` says which words to show (the locale key
 * is `wordsKey`, `ai.paused` and the rest, already in `lib/i18n/locales/`; show
 * them in the page near the button that asked, and never retry a paused or
 * refused call by yourself), `code` is the exact reason, and `periodEnd`
 * (seconds since 1970) says when a used-up allowance, or a limit for the day
 * (`dailyLimit`), renews. For a day limit `limit` says whose: `person` (the one
 * using the app) or `app`. Send `wordsKey` and `periodEnd` to the page, and
 * there show `aiProblemWords({ wordsKey, periodEnd }, locale)` from
 * `lib/ai-words.js`: it puts the renewal time in the visitor's own clock.
 * A used-up allowance that Tellop itself reports on the Mac (`allowance`) has
 * words that send the person to Tellop for more (`ai.allowanceOpenTellop`);
 * online, or from any other AI service, it keeps `ai.allowance`, which never
 * names Tellop: the person there may have no Tellop.
 *
 * Online, Tellop decides outside the app whose allowance pays: the owner's, or a
 * visitor's own once they sign in with Tellop. The app sends nothing about it, and
 * nothing it sends can change it. `sign-in-needed` (`ai.signInToUse`) asks the
 * visitor to sign in, or to sign in again when their sign-in ended: draw
 * `SignInWithTellop` (`components/ui/tellop-sign-in.jsx`) beside those words.
 * `visitor-day-limit` is the day limit the visitor chose for this app, so it reads
 * as their own (`limit` `person`).
 *
 * An answer is a proposal, never an instruction: show it, and save or act on it
 * only when the person accepts it. Send the person's information only for a
 * reason the screen gives (a press on "Write today's summary"), never in the
 * background or at page load, and only what the action needs. Inside Tellop the
 * AI needs no key, so an AI key is never one of the keys this app asks for.
 * Pictures in text requests: PNG or WebP, at most 2048 pixels a side and 512 KB each, two in one
 * request, and 700 KB for all the pictures in one request together (a request
 * carries a picture as text, a third larger); make a larger photo smaller
 * first. A request over these throws `request-over-bound` before it is sent.
 * One request may begin at most four AI calls, and four at once hold all four
 * of its open calls to Tellop, so its reads and saves fail until one answers:
 * ask one after another. Checks never call AI.
 */

import { createHash } from 'node:crypto';
import { fileFacts, keepFile, keptBytesForAi } from './data/files.js';

export const AI_LEVELS = Object.freeze(['quick', 'standard', 'best']);

/** Tellop's address for this app's AI: a name no network serves, answered inside the app's own process. */
const TELLOP_AI_BASE = 'http://ai.tellop.invalid/v1';
/** Set by the Tellop that answers that address; an older Tellop has none, and then nothing is sent. */
const TELLOP_AI = Symbol.for('tellop.ai');

/** One picture, all the pictures in one request, how many, and one whole request, in bytes. */
const PICTURE_BYTES = 512 * 1024;
const PICTURES_BYTES = 700 * 1024;
const PICTURES = 2;
const REQUEST_BYTES = 1_000_000;

const OPTIONS = Object.freeze(['max_tokens', 'max_completion_tokens', 'temperature', 'top_p', 'stop', 'seed',
  'response_format', 'tools', 'tool_choice', 'parallel_tool_calls']);

/** Each reason Tellop can give, by the words a person sees for it. Any other reason is `unavailable`. */
const STATES = Object.freeze({
  'paused-by-person': 'paused',
  'paused-by-guard': 'paused',
  'open-tellop': 'openTellop',
  'notice-shown': 'needsPermission',
  'notice-open': 'needsPermission',
  'notice-later': 'needsPermission',
  'notice-not-now': 'needsPermission',
  'not-signed-in': 'signedOut',
  'no-sign-in-context': 'signedOut',
  'stale-sign-in': 'accountChanged',
  'meter-exhausted': 'allowance',
  'sign-in-needed': 'signInToUse',
  'app-busy': 'busy',
  'account-busy': 'busy',
  busy: 'busy',
  offline: 'offline',
  'level-unknown': 'refused',
  'request-invalid': 'refused',
  'body-refused': 'refused',
  'request-over-bound': 'refused',
  'outside-request': 'refused',
  'model-named': 'refused',
  'not-found': 'refused',
  'method-refused': 'refused',
  'provider-declined': 'refused',
  'picture-not-drawn': 'notDrawnHere',
  'clip-unmeasured': 'clipUnreadable',
  'voice-paused': 'voicePaused',
  dailyLimit: 'dailyLimit',
  appPaused: 'appPaused',
  room: 'room',
  practice: 'practice',
  'app-ai-off': 'appAiOff',
});

/** The words for each state, in `lib/i18n/locales/`. */
const WORDS = Object.freeze({
  paused: 'ai.paused',
  openTellop: 'ai.openTellop',
  needsPermission: 'ai.needsPermission',
  signedOut: 'ai.signedOut',
  signInToUse: 'ai.signInToUse',
  accountChanged: 'ai.accountChanged',
  allowance: 'ai.allowance',
  busy: 'ai.busy',
  offline: 'ai.offline',
  refused: 'ai.refused',
  unavailable: 'ai.unavailable',
  notDrawnHere: 'ai.notDrawnHere',
  clipUnreadable: 'ai.clipUnreadable',
  voicePaused: 'ai.voicePaused',
  dailyLimit: 'ai.dailyLimit',
  personDailyLimit: 'ai.personDailyLimit',
  appPaused: 'ai.appPaused',
  room: 'error.fileRoom',
  practice: 'ai.practice',
  appAiOff: 'ai.appAiOff',
});

/**
 * `limit`: whose day limit a `dailyLimit` met. Only `person` is the person's own; anything else, or none (a Mac
 * app's refusal, or an older Tellop's), is the app's, the meaning `dailyLimit` always had. A
 * `visitor-day-limit` is always the person's own: the limit a signed-in visitor chose for this app.
 */
export class AiProblem extends Error {
  constructor(code, periodEnd, limit) {
    const day = code === 'visitor-day-limit' ? 'person'
      : code === 'dailyLimit' ? (limit === 'person' ? 'person' : 'app') : undefined;
    const state = day === 'person' ? 'personDailyLimit' : Object.hasOwn(STATES, code) ? STATES[code] : 'unavailable';
    super(`ai-${code}`);
    this.name = 'AiProblem';
    this.code = code;
    this.state = state;
    this.wordsKey = WORDS[state];
    this.periodEnd = Number.isSafeInteger(periodEnd) ? periodEnd : undefined;
    this.limit = day;
  }
}

/** A picture for AI to read, as one part of a user message. PNG or WebP only; the limits are in the note above. */
export function picturePart(bytes, type) {
  if (type !== 'image/png' && type !== 'image/webp') throw new AiProblem('request-invalid');
  const picture = Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes);
  if (picture.byteLength > PICTURE_BYTES) throw new AiProblem('request-over-bound');
  return { type: 'image_url', image_url: { url: `data:${type};base64,${picture.toString('base64')}` } };
}

/** The pictures in a request's messages: how many, and their own bytes together. */
function picturesOf(messages) {
  let count = 0;
  let bytes = 0;
  for (const message of messages) {
    for (const part of Array.isArray(message?.content) ? message.content : []) {
      const url = part?.type === 'image_url' ? part.image_url?.url : undefined;
      if (typeof url !== 'string') continue;
      count += 1;
      const data = url.slice(url.indexOf(',') + 1);
      bytes += Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
    }
  }
  return { count, bytes };
}

function insideTellop() {
  return process.env.TELLOP_INTERNAL_RECORDS === '1';
}

/** Online (workerd) this code runs on a server, as `lib/ai-words.js` tells it. */
const onlineServer = () => globalThis.navigator?.userAgent === 'Cloudflare-Workers';

/**
 * Tellop's own typed refusal. Only Tellop on the Mac says a used-up allowance this way (online it is a bare 402), and
 * only there the words send the person to Tellop, whose own window says what they can do.
 */
function tellopProblem(error) {
  const problem = new AiProblem(error.code, error.period_end, error.limit);
  if (problem.state === 'allowance' && insideTellop() && !onlineServer()) problem.wordsKey = 'ai.allowanceOpenTellop';
  return problem;
}

function request({ level, messages, signal, ...options }, stream) {
  if (!AI_LEVELS.includes(level)) throw new AiProblem('level-unknown');
  if (!Array.isArray(messages) || messages.length === 0) throw new AiProblem('request-invalid');
  if (Object.hasOwn(options, 'model')) throw new AiProblem('model-named');
  const body = { messages, stream };
  for (const name of OPTIONS) if (options[name] !== undefined) body[name] = options[name];
  const pictures = picturesOf(messages);
  if (pictures.count > PICTURES || pictures.bytes > PICTURES_BYTES) throw new AiProblem('request-over-bound');
  const headers = { 'content-type': 'application/json' };
  let base = TELLOP_AI_BASE;
  if (insideTellop()) {
    if (globalThis[TELLOP_AI] === undefined) throw new AiProblem('unavailable');
    headers['x-tellop-level'] = level;
  } else {
    base = process.env.AI_BASE_URL;
    if (typeof base !== 'string' || base.length === 0) throw new AiProblem('unavailable');
    if (process.env.AI_API_KEY) headers.authorization = `Bearer ${process.env.AI_API_KEY}`;
    const model = process.env[`AI_MODEL_${level.toUpperCase()}`] || process.env.AI_MODEL;
    if (model) body.model = model;
  }
  const sent = JSON.stringify(body);
  if (Buffer.byteLength(sent) > REQUEST_BYTES) throw new AiProblem('request-over-bound');
  return fetch(`${base.replace(/\/+$/u, '')}/chat/completions`, {
    method: 'POST', headers, body: sent, cache: 'no-store', ...(signal ? { signal } : {}),
  }).catch((error) => {
    if (error?.name === 'AbortError') throw error;
    throw new AiProblem('unavailable');
  });
}

async function problemOf(response) {
  let body = null;
  try { body = await response.json(); } catch { /* not a typed answer */ }
  const error = body?.error;
  if (error?.type === 'tellop' && typeof error.code === 'string') return tellopProblem(error);
  if (response.status === 429) return new AiProblem('busy');
  if (response.status === 402) return new AiProblem('meter-exhausted');
  if (response.status === 400) return new AiProblem('request-invalid');
  return new AiProblem('unavailable');
}

export async function askAI(asked) {
  const response = await request(asked, false);
  if (!response.ok) throw await problemOf(response);
  let answer;
  try { answer = await response.json(); } catch { throw new AiProblem('unavailable'); }
  const choice = answer?.choices?.[0];
  if (!choice?.message) throw new AiProblem('unavailable');
  return { text: typeof choice.message.content === 'string' ? choice.message.content : '', message: choice.message,
    finishReason: choice.finish_reason ?? null };
}

export async function* streamAI(asked) {
  const response = await request(asked, true);
  if (!response.ok) throw await problemOf(response);
  if (!response.body) throw new AiProblem('unavailable');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let held = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new AiProblem('unavailable');
      // Events end with a blank line, which a provider may write as CR LF twice.
      held = (held + decoder.decode(value, { stream: true })).replace(/\r\n/gu, '\n');
      let end;
      while ((end = held.indexOf('\n\n')) >= 0) {
        const event = held.slice(0, end);
        held = held.slice(end + 2);
        const data = event.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
        if (data === '') continue;
        if (data === '[DONE]') return;
        let chunk;
        try { chunk = JSON.parse(data); } catch { throw new AiProblem('unavailable'); }
        if (chunk?.error) throw chunk.error.type === 'tellop' && typeof chunk.error.code === 'string' ? tellopProblem(chunk.error) : new AiProblem('unavailable');
        const words = chunk?.choices?.[0]?.delta?.content;
        if (typeof words === 'string' && words.length > 0) yield words;
      }
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

/** Tellop's address for pictures, voice and search: one path for each, answered like the chat address. */
const TELLOP_MEDIA_BASE = 'http://ai.tellop.invalid/v1/tellop';
/** Tellop's own voice names (`speak`): the only names sent to Tellop, whichever AI company speaks them. */
const VOICES = Object.freeze(['female-1', 'female-2', 'female-3', 'female-4', 'male-1', 'male-2', 'male-3', 'male-4', 'neutral-1']);
/** The names of earlier versions, each read as the name that sounds the same. */
const EARLIER_VOICES = Object.freeze({ alloy: 'neutral-1', echo: 'male-1', fable: 'male-3', nova: 'female-1', onyx: 'male-2', shimmer: 'female-2' });
/** Outside Tellop the developer's address speaks OpenAI's voices (`AI_BASE_URL`): one for each of Tellop's names. */
const OUTSIDE_VOICES = Object.freeze({
  'female-1': 'nova', 'female-2': 'shimmer', 'female-3': 'coral', 'female-4': 'sage',
  'male-1': 'echo', 'male-2': 'onyx', 'male-3': 'fable', 'male-4': 'ash', 'neutral-1': 'alloy',
});
/** A voice name as Tellop's own name, or undefined for any other value. */
const voiceNamed = (voice) => (typeof voice !== 'string' ? undefined
  : VOICES.includes(voice) ? voice : Object.hasOwn(EARLIER_VOICES, voice) ? EARLIER_VOICES[voice] : undefined);
/** The languages a recording may be named in, Tellop's own list: any other value is refused before it is sent. */
const LANGUAGES = Object.freeze(['en', 'tr', 'es', 'de', 'fr', 'it', 'pt', 'ja', 'ko', 'zh']);
const MASK_BYTES = 48 * 1024;
/** Outside Tellop: the most a made picture's bytes may weigh before they are kept. */
const MADE_PICTURE_BYTES = 8 * 1024 * 1024;
const DIGEST = /^[0-9a-f]{64}$/u;

/** Inside Tellop: one call to Tellop's address, its answer read whole. */
async function askTellop(op, input, signal) {
  if (globalThis[TELLOP_AI] === undefined) throw new AiProblem('unavailable');
  const response = await fetch(`${TELLOP_MEDIA_BASE}/${op}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input), cache: 'no-store',
    ...(signal ? { signal } : {}),
  }).catch((error) => {
    if (error?.name === 'AbortError') throw error;
    throw new AiProblem('unavailable');
  });
  if (!response.ok) throw await problemOf(response);
  try { return await response.json(); } catch { throw new AiProblem('unavailable'); }
}

/** Outside Tellop: the developer's address and key, and the model the environment names for this kind of call. */
async function askOutside(path, body, kind, signal) {
  const base = process.env.AI_BASE_URL;
  if (typeof base !== 'string' || base.length === 0) throw new AiProblem('unavailable');
  const headers = {};
  if (process.env.AI_API_KEY) headers.authorization = `Bearer ${process.env.AI_API_KEY}`;
  const model = process.env[`AI_MODEL_${kind}`];
  let sent = body;
  if (body instanceof FormData) { if (model) body.set('model', model); }
  else { headers['content-type'] = 'application/json'; sent = JSON.stringify(model ? { ...body, model } : body); }
  const response = await fetch(`${base.replace(/\/+$/u, '')}${path}`, {
    method: 'POST', headers, body: sent, cache: 'no-store', ...(signal ? { signal } : {}),
  }).catch((error) => {
    if (error?.name === 'AbortError') throw error;
    throw new AiProblem('unavailable');
  });
  if (!response.ok) throw await problemOf(response);
  return response;
}

/**
 * Outside Tellop: bytes kept in `.data/files/`, answered as `keepFile` answers. A file AI made is looked up once
 * (`fileFacts`), which names it, so it is never discarded, as inside Tellop (nobody else knows its digest yet).
 */
async function keepOutside(bytes) {
  const kept = await keepFile(new Request('http://app.invalid/keep', { method: 'POST', body: bytes }));
  await fileFacts(kept.file);
  return kept;
}

/** Outside Tellop: a kept file's bytes. */
async function keptBytes(file) {
  const bytes = await keptBytesForAi(file);
  if (bytes === null) throw new AiProblem('request-invalid');
  return bytes;
}

function promptOf(prompt) {
  if (typeof prompt !== 'string' || prompt.trim().length === 0) throw new AiProblem('request-invalid');
  if (prompt.length > 8192) throw new AiProblem('request-over-bound');
  return prompt;
}

/** A picture's type by its own first bytes: PNG, WebP or JPEG, else none. */
function pictureType(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { type: 'image/png', name: 'picture.png' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { type: 'image/jpeg', name: 'picture.jpg' };
  if (Buffer.from(bytes.subarray(0, 4)).toString('latin1') === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString('latin1') === 'WEBP') return { type: 'image/webp', name: 'picture.webp' };
  return undefined;
}

/** Outside Tellop: the made picture's bytes from the answer, kept. An answer that is only an address is refused. */
async function pictureOutside(response) {
  let answer;
  try { answer = await response.json(); } catch { throw new AiProblem('unavailable'); }
  const data = answer?.data?.[0]?.b64_json;
  if (typeof data !== 'string') throw new AiProblem('unavailable');
  if (data.length > Math.ceil(MADE_PICTURE_BYTES / 3) * 4) throw new AiProblem('response-too-large');
  const bytes = Buffer.from(data, 'base64');
  if (pictureType(bytes) === undefined) throw new AiProblem('unavailable');
  return await keepOutside(bytes);
}

/** Draws a picture. Answers a kept file, `{ file, size, kind, shows }`. */
export async function picture({ prompt, signal } = {}) {
  const words = promptOf(prompt);
  if (insideTellop()) return { ...(await askTellop('picture', { prompt: words }, signal)), shows: 'picture' };
  return await pictureOutside(await askOutside('/images/generations', { prompt: words, size: '1536x1024', n: 1 }, 'PICTURE', signal));
}

/** A bounded WebP header, with no decoder in the app server. Mirrors Tellop's shared picture-byte reader. */
function photoSize(bytes) {
  const b = Buffer.from(bytes);
  if (b.length < 25 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return undefined;
  const kind = b.toString('ascii', 12, 16);
  if (kind === 'VP8L' && b[20] === 0x2f) {
    return { width: (b[21] | ((b[22] & 0x3f) << 8)) + 1,
      height: ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)) + 1 };
  }
  if (b.length < 30) return undefined;
  if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  if (kind === 'VP8 ' && b[23] === 0x9d && b[24] === 1 && b[25] === 0x2a) {
    const width = b.readUInt16LE(26) & 0x3fff, height = b.readUInt16LE(28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : undefined;
  }
  return undefined;
}

function photoReferenceSize(bytes) {
  const tagAt = (b, at, tag) => [...tag].every((c, i) => b[at + i] === c.charCodeAt(0));
  if (!tagAt(bytes, 0, 'RIFF') || !tagAt(bytes, 8, 'WEBP') || bytes.length < 26) return undefined;
  const u32 = (at) => (bytes[at] + bytes[at + 1] * 256 + bytes[at + 2] * 65536 + bytes[at + 3] * 16777216);
  if (u32(4) !== bytes.length - 8) return undefined;
  let at = 12;
  let chunks = 0;
  let frame;
  let canvas;
  let alpha = false;
  while (at < bytes.length) {
    if (++chunks > 64 || at + 8 > bytes.length) return undefined;
    const length = u32(at + 4);
    const end = at + 8 + length;
    const padded = end + (length % 2);
    if (end > bytes.length || padded > bytes.length || (padded > end && bytes[end] !== 0)) return undefined;
    if (tagAt(bytes, at, 'VP8X')) {
      if (at !== 12 || length !== 10 || (bytes[at + 8] & 0xc3) !== 0 ||
          bytes[at + 9] !== 0 || bytes[at + 10] !== 0 || bytes[at + 11] !== 0) return undefined;
      canvas = photoSize(bytes);
      if (canvas === undefined) return undefined;
    } else if (tagAt(bytes, at, 'VP8 ') || tagAt(bytes, at, 'VP8L')) {
      const lossless = tagAt(bytes, at, 'VP8L');
      if (frame !== undefined || length < (lossless ? 5 : 10) ||
          (lossless ? (bytes[at + 12] & 0xe0) !== 0 || alpha : (bytes[at + 8] & 1) !== 0)) return undefined;
      const header = new Uint8Array(30);
      header.set(bytes.subarray(0, 12));
      header.set(bytes.subarray(at, Math.min(end, at + 18)), 12);
      frame = photoSize(header);
      if (frame === undefined) return undefined;
    } else if (tagAt(bytes, at, 'ALPH')) {
      if (canvas === undefined || alpha || frame !== undefined || length === 0) return undefined;
      alpha = true;
    } else if (!['ICCP', 'EXIF', 'XMP '].some(tag => tagAt(bytes, at, tag))) {
      return undefined;
    }
    at = padded;
  }
  if (frame === undefined || (canvas !== undefined && (canvas.width !== frame.width || canvas.height !== frame.height))) return undefined;
  return frame;
}

/** Draws from one or two owned, measured WebP copies. Originals stay in the file store. */
export async function pictureFromPhotos({ files, prompt, signal } = {}) {
  const words = promptOf(prompt);
  if (!Array.isArray(files) || files.length === 0) throw new AiProblem('request-invalid');
  if (files.length > PICTURES) throw new AiProblem('request-over-bound');
  if (files.some(file => typeof file !== 'string' || !DIGEST.test(file)) || new Set(files).size !== files.length) throw new AiProblem('request-invalid');
  const refs = [...files];
  if (insideTellop()) return { ...(await askTellop('picture-from-photos', { files: refs, prompt: words }, signal)), shows: 'picture' };
  const form = new FormData();
  for (const file of refs) {
    const bytes = await keptBytesForAi(file, PICTURE_BYTES);
    if (bytes === null) throw new AiProblem('request-invalid');
    const size = photoReferenceSize(bytes);
    if (!size || size.width <= 0 || size.height <= 0 || size.width > 1024 || size.height > 1024 ||
        createHash('sha256').update(bytes).digest('hex') !== file) throw new AiProblem('request-invalid');
    form.append('image[]', new Blob([bytes], { type: 'image/webp' }), 'reference.webp');
  }
  form.set('prompt', words);
  return await pictureOutside(await askOutside('/images/edits', form, 'PICTURE', signal));
}

/** Changes a picture this app drew (`file`), where the PNG `mask` is clear. Answers a kept file, like `picture`. */
export async function editPicture({ file, mask, prompt, signal } = {}) {
  const words = promptOf(prompt);
  if (typeof file !== 'string' || !DIGEST.test(file)) throw new AiProblem('request-invalid');
  const masked = Buffer.from(mask instanceof ArrayBuffer ? new Uint8Array(mask) : mask ?? []);
  if (masked.byteLength === 0) throw new AiProblem('request-invalid');
  if (masked.byteLength > MASK_BYTES) throw new AiProblem('request-over-bound');
  if (insideTellop()) {
    return { ...(await askTellop('edit-picture', { prompt: words, file, mask: masked.toString('base64') }, signal)), shows: 'picture' };
  }
  const form = new FormData();
  const picture = await keptBytes(file);
  const label = pictureType(picture);
  if (label === undefined) throw new AiProblem('request-invalid');
  form.set('image', new Blob([picture], { type: label.type }), label.name);
  form.set('mask', new Blob([masked], { type: 'image/png' }), 'mask.png');
  form.set('prompt', words);
  return await pictureOutside(await askOutside('/images/edits', form, 'PICTURE', signal));
}

/** Writes down a kept recording (`file`), in `language` when the app names one. Answers `{ text }`. */
export async function transcribe({ file, language, signal } = {}) {
  if (typeof file !== 'string' || !DIGEST.test(file)) throw new AiProblem('request-invalid');
  if (language !== undefined && !LANGUAGES.includes(language)) throw new AiProblem('request-invalid');
  if (insideTellop()) return await askTellop('transcribe', language === undefined ? { file } : { file, language }, signal);
  const form = new FormData();
  form.set('file', new Blob([await keptBytes(file)], { type: 'audio/mp4' }), 'recording.m4a');
  if (language !== undefined) form.set('language', language);
  const response = await askOutside('/audio/transcriptions', form, 'TRANSCRIBE', signal);
  let answer;
  try { answer = await response.json(); } catch { throw new AiProblem('unavailable'); }
  if (typeof answer?.text !== 'string') throw new AiProblem('unavailable');
  return { text: answer.text };
}

/** Speaks `text` in one of Tellop's nine voices. Answers a kept MP3, like `picture`, with `aiVoice`. */
export async function speak({ text, voice = 'female-1', signal } = {}) {
  const named = voiceNamed(voice);
  if (typeof text !== 'string' || text.trim().length === 0 || named === undefined) throw new AiProblem('request-invalid');
  if (text.length > 4096) throw new AiProblem('request-over-bound');
  if (insideTellop()) return { ...(await askTellop('speak', { text, voice: named }, signal)), shows: 'sound' };
  const spoken = { input: text, voice: OUTSIDE_VOICES[named], response_format: 'mp3' };
  const response = await askOutside('/audio/speech', spoken, 'SPEECH', signal);
  return { ...(await keepOutside(new Uint8Array(await response.arrayBuffer()))), aiVoice: true };
}

/*
 * Search by meaning comes in a later version (the opening note): no app calls the one below yet, and no page
 * offers it. Outside Tellop it names `AI_MODEL_EMBED`.
 */

/** A later version's: one vector for each of up to eight texts, for search by meaning. Answers `{ vectors }`. */
export async function embed({ inputs, signal } = {}) {
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.some((text) => typeof text !== 'string' || text.length === 0)) {
    throw new AiProblem('request-invalid');
  }
  if (inputs.length > 8 || inputs.some((text) => Buffer.byteLength(text) > 8192)) throw new AiProblem('request-over-bound');
  if (insideTellop()) return await askTellop('embed', { inputs }, signal);
  const response = await askOutside('/embeddings', { input: inputs }, 'EMBED', signal);
  let answer;
  try { answer = await response.json(); } catch { throw new AiProblem('unavailable'); }
  const vectors = Array.isArray(answer?.data) ? answer.data.map((row) => row?.embedding) : [];
  if (vectors.length !== inputs.length || !vectors.every(Array.isArray)) throw new AiProblem('unavailable');
  return { vectors };
}
