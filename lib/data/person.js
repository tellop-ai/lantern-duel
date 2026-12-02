/**
 * Who is using this app right now (`AGENTS.md` rule 1).
 *
 * `await currentPerson()` answers `{ id, name, role, preview, signedIn, pays, familyName, email }`:
 *
 *  - `role` is `'owner'`, `'member'`, `'viewer'` or `'helper'`. Draw only the
 *    buttons that role may use: the host refuses the rest anyway, and a
 *    refused change shows `error.cannotChange` ("You cannot change this.").
 *  - `name` is text to draw, or `null` when the host knows no name: then draw
 *    a word of the app's own for "you".
 *  - `preview` is `true` only while the app's owner looks at the app as a
 *    Member or a Viewer. Draw a way back then: a link to `/.tellop/door/as`.
 *  - `id` names one person in this app, the same on every visit: `'owner'`
 *    for the app's owner, on the computer and online alike (also while they
 *    look as a Member or a Viewer), and the door's `p_` id for anyone else.
 *  - `signedIn` is `true` when a visitor signed in with Tellop at this app's
 *    door, `false` when they may and have not, and `null` where sign-in is
 *    not for this person (the owner, the computer, an app whose owner did not
 *    turn it on). For visitors online, sign-in is Tellop's: draw only
 *    `<SignInWithTellop />` while it is `false` and `<SignOutOfTellop />`
 *    while it is `true` (`components/ui/tellop-sign-in.jsx`). For those visitors, never draw a
 *    sign-in form, a password field or an account screen of your own.
 *  - `pays` says whose AI allowance this person's AI uses first: `'owner'`,
 *    `'visitor'` (their own, only while signed in), or `null` when the host
 *    does not say. The app never chooses it: Tellop does, outside the app.
 *  - `familyName` and `email` are a signed-in visitor's family name and the
 *    address their Tellop account verified, as text, or `null`. `name` is
 *    then their given name. They are `null` for everyone else.
 *
 * The host answers, never the app or the browser. Inside Tellop on the
 * computer, Tellop answers the app's owner (the account's name, role
 * `owner`). Online, Tellop's wrapper reads
 * `GET http://records.tellop.invalid/person`, the person the door let in.
 * Nothing a request carries (a header, a cookie, a field, an address) can
 * name the person, so this takes no argument. An app outside Tellop has one
 * person, the one who runs it: its owner.
 *
 * A host answer of any other shape, or no answer inside Tellop, is refused
 * with `error.storageUnreadable` rather than guessed: never the owner by
 * default where a host is present.
 *
 * A page that asks is drawn for each visit, never ahead of time: this first
 * awaits Next's `connection()`, so `next build`, where nobody visits and no
 * host answers, cannot draw it once as the owner and serve that to everyone.
 */

import process from 'node:process';

import { DataError } from './refusal.js';

/** The roles a person may hold, as the host names them. */
export const ROLES = Object.freeze(['owner', 'member', 'viewer', 'helper']);

/** Where the owner goes back to their own view after looking as a Member or a Viewer. */
export const BACK_TO_OWNER = '/.tellop/door/as';
/** Whose allowance AI uses first, as the host names it. */
export const PAYERS = Object.freeze(['owner', 'visitor']);

const PERSON_DOOR = Symbol.for('tellop.person');
const TELLOP_DOORS = ['tellop.internalRecordsAction', 'tellop.internalRecordsRead', 'tellop.internalFiles'].map((name) => Symbol.for(name));
/** Only an owner looking at the app in a lower role is in a preview. */
const PREVIEW_ROLES = Object.freeze(['member', 'viewer']);
/** The longest name the host hands on, in characters. */
const MAX_NAME = 64;
/** The owner's id, on the computer and online; anyone else's is the door's: `p_` and 22 letters, digits, `-` or `_`. */
const OWNER_ID = 'owner';
const DOOR_ID = /^p_[A-Za-z0-9_-]{22}$/u;
/**
 * A signed-in visitor's longest address, in characters, and its shape: one `@` with text on each side, and no
 * space, control, invisible or direction-changing character, nor half of a character.
 */
const MAX_EMAIL = 254;
const EMAIL = /^[^\s@\p{Cc}\p{Cf}\p{Cs}]+@[^\s@\p{Cc}\p{Cf}\p{Cs}]+$/u;
/** What a family name never holds: a control character, a direction change, or half of a character. */
const NOT_IN_NAME = /[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]/u;
/** The keys a host adds about a visitor's sign-in: all four together, or none (the computer, an older door). */
const VISITOR_KEYS = Object.freeze(['signedIn', 'pays', 'familyName', 'email']);
const NOT_SIGNED_IN = Object.freeze({ signedIn: null, pays: null, familyName: null, email: null });
const OUTSIDE_TELLOP = Object.freeze({ id: OWNER_ID, name: null, role: 'owner', preview: false, ...NOT_SIGNED_IN });

function insideTellop() {
  return process.env.TELLOP_INTERNAL_RECORDS === '1' || TELLOP_DOORS.some((door) => globalThis[door] !== undefined);
}

/**
 * Waits for the visit this call belongs to, so Next draws the page for each
 * visit and never in `next build`, where there is none (`connection()`). Next
 * names itself in `NEXT_RUNTIME`; a check under `node --test` has no Next and
 * no visit to wait for.
 */
async function forThisVisit() {
  if (!process.env.NEXT_RUNTIME) return;
  // `.js`: Node's own loader (a check that sets NEXT_RUNTIME) finds no file without it; Next's finds either.
  const { connection } = await import('next/server.js');
  await connection();
}

/** A name the host hands on: `null`, or text of 1 to 64 characters that is not only spaces. */
const nameShaped = (name) => name === null || (typeof name === 'string' && name.trim() !== '' && [...name].length <= MAX_NAME);

/**
 * The visitor part of the host's answer, or `null` when it is any other shape. A signed-in visitor may carry a
 * family name and an address; nobody else does, and only a signed-in visitor pays for their own AI.
 */
function visitorShaped(answer, id) {
  const { signedIn, pays, familyName, email } = answer;
  if (typeof signedIn !== 'boolean' || id === OWNER_ID) return null;
  if (!(pays === null || PAYERS.includes(pays)) || (pays === 'visitor' && !signedIn)) return null;
  if (!nameShaped(familyName) || (familyName !== null && NOT_IN_NAME.test(familyName))) return null;
  if (email !== null && (typeof email !== 'string' || [...email].length > MAX_EMAIL || !EMAIL.test(email))) return null;
  if (!signedIn && (familyName !== null || email !== null)) return null;
  return { signedIn, pays, familyName, email };
}

/** The host's answer as this helper hands it on, or `null` when it is any other shape. */
function shaped(answer) {
  if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) return null;
  const keys = Object.keys(answer);
  const previewed = keys.includes('preview');
  const visitor = VISITOR_KEYS.some((key) => keys.includes(key));
  const expected = 3 + (previewed ? 1 : 0) + (visitor ? VISITOR_KEYS.length : 0);
  if (keys.length !== expected || ![...['id', 'name', 'role'], ...(visitor ? VISITOR_KEYS : [])].every((key) => keys.includes(key))) return null;
  const { id, name, role, preview } = answer;
  if (typeof id !== 'string' || !(id === OWNER_ID || DOOR_ID.test(id)) || !ROLES.includes(role)) return null;
  if (!nameShaped(name)) return null;
  if (previewed && (preview !== true || !PREVIEW_ROLES.includes(role))) return null;
  // Only the owner is `'owner'`, in their own role or looking in a lower one.
  if ((id === OWNER_ID) !== (role === 'owner' || previewed)) return null;
  const signIn = visitor ? visitorShaped(answer, id) : NOT_SIGNED_IN;
  if (signIn === null) return null;
  return Object.freeze({ id, name, role, preview: previewed, ...signIn });
}

/**
 * The person using the app in this request.
 *
 * @returns {Promise<{ id: string, name: string | null, role: 'owner' | 'member' | 'viewer' | 'helper', preview: boolean,
 *   signedIn: boolean | null, pays: 'owner' | 'visitor' | null, familyName: string | null, email: string | null }>}
 */
export async function currentPerson() {
  await forThisVisit();
  const door = globalThis[PERSON_DOOR];
  if (door === undefined && !insideTellop()) return OUTSIDE_TELLOP;
  if (typeof door !== 'function') throw new DataError('error.storageUnreadable');
  let answer;
  try {
    answer = await door();
  } catch {
    throw new DataError('error.storageUnreadable');
  }
  const person = shaped(answer);
  if (person === null) throw new DataError('error.storageUnreadable');
  return person;
}
