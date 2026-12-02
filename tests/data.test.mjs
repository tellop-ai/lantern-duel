/**
 * What this app stores, checked against a throwaway store.
 *
 * `APP_DATA_FILE` is the one thing that decides where this app keeps what
 * people save into it (`lib/data/index.js`), so pointing it at a temporary
 * folder is how a check runs against a real store without touching the one a
 * person is using. The folder is removed again afterwards.
 *
 * The two seeded people are a contract rather than a convenience: Tellop's own
 * harnesses and the publish security probes look for exactly these two
 * identities and their notes (`lib/data/test-users.js`). So they are checked
 * here by name, and the rule underneath them - that a read always names whose
 * information it is reading - is checked by asking one person for the other
 * person's notes and getting nothing.
 *
 * Nothing here reaches the network, and no extra package is needed: the checks
 * run on what Node itself provides.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, before, test } from 'node:test';

/*
 * The store and the steps that build its shape are both found relative to the
 * folder the app is started from, so this check states that folder rather than
 * inheriting whatever one it happened to be run from.
 */
const projectRoot = path.join(import.meta.dirname, '..');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'app-checks-'));
const startedIn = process.cwd();
process.chdir(projectRoot);
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const { DataError, MAX_NOTE_LENGTH, addNoteFor, closeStorage, findPerson, listNotesFor, modelAction, modelBatch, removeNoteFor, savePerson } =
  await import('../lib/data/index.js');
const { PRIMARY_TEST_USER, TEST_USERS, seedTestUsers } = await import('../lib/data/test-users.js');
const notesRoute = await import('../app/api/notes/route.js');

const [personA, personB] = TEST_USERS;

before(async () => {
  await seedTestUsers();
});

after(async () => {
  await closeStorage();
  process.chdir(startedIn);
  rmSync(scratch, { recursive: true, force: true });
});

test('the two sample people are the ones everything else looks for', () => {
  assert.equal(TEST_USERS.length, 2);
  assert.equal(PRIMARY_TEST_USER, personA);
  assert.deepEqual(
    TEST_USERS.map((user) => user.id),
    ['test-user-a', 'test-user-b'],
  );
  for (const user of TEST_USERS) {
    assert.equal(Object.isFrozen(user), true, user.id);
    assert.ok(user.notes.length > 0, `${user.id} has nothing saved against it`);
  }
});

test('the sample people are saved, marked as samples, and saved only once', async () => {
  for (const user of TEST_USERS) {
    const found = await findPerson(user.id);
    assert.equal(found?.name, user.name);
    assert.equal(found?.isSample, true, `${user.id} is not marked as a sample`);
  }
  // Running it again is safe: nothing new is added on top of what is there.
  const again = await seedTestUsers();
  assert.equal(again.notesAdded, 0);
  assert.deepEqual(
    (await listNotesFor(personA.id)).map((note) => note.body).sort(),
    [...personA.notes].sort(),
  );
});

test('a read only ever answers with one person’s own notes', async () => {
  const mine = await listNotesFor(personA.id);
  const theirs = await listNotesFor(personB.id);
  assert.ok(mine.length > 0);
  assert.ok(theirs.length > 0);
  for (const note of mine) assert.equal(note.ownerId, personA.id);
  const bodies = new Set(mine.map((note) => note.body));
  for (const note of theirs) assert.equal(bodies.has(note.body), false, note.body);
});

test('a note is saved against its owner and comes back newest first', async () => {
  const owner = 'checks-owner';
  await savePerson({ id: owner, name: 'Someone' });
  await addNoteFor(owner, 'first thing');
  await addNoteFor(owner, 'second thing');
  const saved = await listNotesFor(owner);
  assert.deepEqual(
    saved.map((note) => note.body),
    ['second thing', 'first thing'],
  );
  assert.equal(typeof saved[0]?.createdAt, 'string');
});

test('exported model actions and atomic batches use the direct client', async () => {
  const values = await modelBatch([
    { model: 'Person', action: 'create', args: { data: { id: 'batch-owner', name: 'Batch owner' } } },
    { model: 'Note', action: 'create', args: { data: { ownerId: 'batch-owner', body: 'from batch', createdAt: 'now' } } },
  ]);
  assert.equal(values[1].body, 'from batch');
  const owner = await modelAction('Person', 'findUnique', { where: { id: 'batch-owner' }, include: { notes: true } });
  assert.equal(owner.notes[0].body, 'from batch');
});

test('contained model actions distinguish an unconfirmed save from a refusal', async () => {
  const key = Symbol.for('tellop.internalRecordsAction');
  const prior = process.env.TELLOP_INTERNAL_RECORDS;
  process.env.TELLOP_INTERNAL_RECORDS = '1';
  try {
    globalThis[key] = async () => { throw new Error('records-delivery-uncertain'); };
    await assert.rejects(() => modelAction('Person', 'create', { data: { id: 'unconfirmed', name: 'Maybe' } }),
      error => error instanceof DataError && error.messageKey === 'error.saveUnconfirmed');
    globalThis[key] = async () => { throw new Error('records-refused'); };
    await assert.rejects(() => modelBatch([{ model: 'Person', action: 'create', args: { data: { id: 'refused', name: 'No' } } }]),
      error => error instanceof DataError && error.messageKey === 'error.saveFailed');
    await assert.rejects(() => modelAction('Person', 'findMany', {}),
      error => error instanceof DataError && error.messageKey === 'error.storageUnreadable');
  } finally {
    delete globalThis[key];
    if (prior === undefined) delete process.env.TELLOP_INTERNAL_RECORDS;
    else process.env.TELLOP_INTERNAL_RECORDS = prior;
  }
});

test('a note nobody owns, or nobody wrote, is refused in words a person can read', async () => {
  await assert.rejects(() => listNotesFor('   '), (error) => {
    assert.equal(error instanceof DataError, true);
    assert.equal(error.messageKey, 'error.ownerMissing');
    return true;
  });
  await assert.rejects(() => addNoteFor(personA.id, '   '), (error) => {
    assert.equal(error.messageKey, 'error.textMissing');
    return true;
  });
  await assert.rejects(() => addNoteFor(personA.id, 'x'.repeat(MAX_NOTE_LENGTH + 1)), (error) => {
    assert.equal(error.messageKey, 'error.textTooLong');
    return true;
  });
});

test('a first note makes its person, and a later one leaves the person as it is', async () => {
  // A note belongs to a person, and only the seeded test people exist ahead of time.
  const note = await addNoteFor('first-time-person', 'a note', { name: 'Ayşe' });
  assert.equal(note.ownerId, 'first-time-person');
  assert.deepEqual(await findPerson('first-time-person'), { id: 'first-time-person', name: 'Ayşe', isSample: false });
  await addNoteFor('first-time-person', 'another note', { name: 'Someone else' });
  assert.equal((await findPerson('first-time-person'))?.name, 'Ayşe');
  await addNoteFor('no-name-person', 'a note');
  assert.equal((await findPerson('no-name-person'))?.name, 'no-name-person');
  await addNoteFor(personA.id, 'a sample person’s note');
  assert.deepEqual(await findPerson(personA.id), { id: personA.id, name: personA.name, isSample: true });
});

test('the notes address acts for the person the host names, never one the request names', async () => {
  const PERSON = Symbol.for('tellop.person');
  const member = Object.freeze({ id: `p_${'m'.repeat(22)}`, name: null, role: 'member' });
  const call = (method, body, query = '') => notesRoute[method](new Request(`http://app.invalid/api/notes${query}`,
    body === null ? {} : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const theirs = (await listNotesFor(personA.id))[0];
  assert.ok(theirs !== undefined);
  globalThis[PERSON] = async () => member;
  try {
    const read = await call('GET', null, `?owner=${personA.id}`);
    assert.equal(read.status, 200);
    assert.deepEqual((await read.json()).notes, []);
    const saved = await call('POST', { owner: personA.id, text: 'mine, not theirs' });
    assert.equal(saved.status, 201);
    assert.equal((await saved.json()).note.ownerId, member.id);
    assert.equal((await findPerson(member.id))?.name, member.id);
    assert.equal((await listNotesFor(personA.id)).some((note) => note.body === 'mine, not theirs'), false);
    assert.deepEqual(await (await call('DELETE', { owner: personA.id, id: theirs.id })).json(), { removed: false });
    assert.equal((await listNotesFor(personA.id)).some((note) => note.id === theirs.id), true);
    assert.deepEqual((await (await call('GET', null)).json()).notes.map((note) => note.body), ['mine, not theirs']);
  } finally {
    delete globalThis[PERSON];
  }
  // With no host, the one person is the app's owner.
  const own = await call('POST', { owner: personA.id, text: 'the owner’s note' });
  assert.equal((await own.json()).note.ownerId, 'owner');
});

test('one person cannot remove another person’s note', async () => {
  const target = (await listNotesFor(personB.id))[0];
  assert.ok(target !== undefined);
  assert.equal(await removeNoteFor(personA.id, target.id), false);
  // Counted off the contract above rather than written out, so a second note
  // added to the sample people does not fail this for a reason of its own.
  assert.equal((await listNotesFor(personB.id)).length, personB.notes.length);
  assert.equal(await removeNoteFor(personB.id, target.id), true);
  assert.equal((await listNotesFor(personB.id)).length, personB.notes.length - 1);
});

test('sample information is refused on an app that says it is live', async () => {
  const was = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(() => seedTestUsers(), /Refusing to add sample information/);
    const forced = await seedTestUsers({ allowOnLiveApp: true });
    assert.deepEqual(forced.users, [personA.id, personB.id]);
  } finally {
    if (was === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = was;
  }
});

test('a change sent as anything but JSON is refused before it is read, and nothing is saved or removed', async () => {
  // A page on another website can send plain text or a form here without asking first; never JSON.
  const send = (method, type, body) => notesRoute[method](new Request('http://app.invalid/api/notes', {
    method, ...(type === null ? { body: new TextEncoder().encode(JSON.stringify(body)) } // bytes carry no type of their own
      : { headers: { 'content-type': type }, body: JSON.stringify(body) }) }));
  const before = (await listNotesFor('owner')).length;
  for (const type of [null, 'text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonx']) {
    const saved = await send('POST', type, { owner: personA.id, text: 'sent from another website' });
    assert.equal(saved.status, 415, String(type));
    assert.deepEqual(await saved.json(), { problem: 'error.saveRefused' });
  }
  assert.equal((await listNotesFor('owner')).length, before);
  const kept = await send('POST', 'Application/JSON; charset=utf-8', { owner: personA.id, text: 'sent from this app' });
  assert.equal(kept.status, 201);
  const { note } = await kept.json();
  assert.equal((await send('DELETE', 'text/plain', { owner: personA.id, id: note.id })).status, 415);
  assert.equal((await listNotesFor('owner')).some((each) => each.id === note.id), true);
  assert.deepEqual(await (await send('DELETE', 'application/json', { owner: personA.id, id: note.id })).json(), { removed: true });
});
