import { addNoteFor, DataError, listNotesPageFor, removeNoteFor } from '../../../lib/data/index.js';
import { currentPerson } from '../../../lib/data/person.js';

/**
 * Notes, read and saved.
 *
 * **Sharing with other websites is off, and it is off by omission.** No response
 * here carries `Access-Control-Allow-Origin`, so a browser refuses to hand this
 * app's answers to a page on another site. `AGENTS.md` rule 3 forbids adding
 * one, `OPTIONS` answers no preflight at all, and Tellop's conformance suite
 * fails if any such header appears. A `*` here would let any website on the
 * internet read whatever the person using this app can read.
 *
 * Whose notes: always the person using the app, `currentPerson()`, as the host
 * names them. Nothing the request carries (`?owner=`, a field) can name another
 * person. There is no address that returns everyone's notes.
 *
 * **A change is read only from a body sent as `application/json`** (`AGENTS.md`
 * rule 3). A page on another website can send this app a plain-text or form
 * body without asking first, but never a JSON one, so anything else is refused
 * with 415 before it is read.
 *
 * Refusals travel as message KEYS, never as sentences: the words are chosen in
 * the reader's language where they are displayed.
 */
export const dynamic = 'force-dynamic';

/**
 * @param {unknown} body
 * @param {number} status
 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

/** @param {unknown} error */
function refusal(error) {
  if (error instanceof DataError) return json({ problem: error.messageKey }, error.messageKey === 'error.saveUnconfirmed' ? 503 : 400);
  return json({ problem: 'error.saveFailed' }, 500);
}

/** @param {Request} request */
function sentAsJson(request) {
  return request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

/** @param {Request} request */
export async function GET(request) {
  const before = new URL(request.url).searchParams.get('before');
  try {
    const cursor = before === null ? null : Number(before);
    if (before !== null && (!/^[1-9][0-9]*$/u.test(before) || !Number.isSafeInteger(cursor))) throw new DataError('error.notFound');
    return json(await listNotesPageFor((await currentPerson()).id, cursor));
  } catch (error) {
    return refusal(error);
  }
}

/** @param {Request} request */
export async function POST(request) {
  if (!sentAsJson(request)) return json({ problem: 'error.saveRefused' }, 415);
  /** @type {unknown} */
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ problem: 'error.textMissing' }, 400);
  }
  const body = /** @type {{ text?: unknown }} */ (payload ?? {});
  try {
    const person = await currentPerson();
    return json({ note: await addNoteFor(person.id, body.text, { name: person.name }) }, 201);
  } catch (error) {
    return refusal(error);
  }
}

/** @param {Request} request */
export async function DELETE(request) {
  if (!sentAsJson(request)) return json({ problem: 'error.saveRefused' }, 415);
  let payload;
  try { payload = await request.json(); }
  catch { return json({ problem: 'error.notFound' }, 400); }
  const body = /** @type {{ id?: unknown }} */ (payload ?? {});
  try { return json({ removed: await removeNoteFor((await currentPerson()).id, body.id) }); }
  catch (error) { return refusal(error); }
}

/**
 * No cross-origin preflight is answered. Same-origin requests never send one,
 * so this costs the app nothing and closes the door explicitly.
 */
export function OPTIONS() {
  return new Response(null, { status: 405, headers: { allow: 'GET, POST, DELETE' } });
}
