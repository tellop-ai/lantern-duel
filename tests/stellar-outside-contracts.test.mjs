/**
 * The outside contracts list, `stellar/outside-contracts.json`, checked.
 *
 * It names the contracts already on the test network that this app's own
 * contracts use: a flat object of a name and a contract address. It is the only
 * place such an address is written, and `loadOutsideContract(name)` answers one
 * only while the whole list is good: one wrong entry refuses every name, with
 * its reason. The list is read from real files on disk, in a temporary folder
 * removed afterwards. Nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { Asset, Networks, StrKey } from '@stellar/stellar-sdk';

import {
  OUTSIDE_CONTRACTS_FILE,
  OUTSIDE_CONTRACTS_MAX_BYTES,
  OUTSIDE_CONTRACTS_MOST,
  TEST_MONEY_CONTRACT,
  outsideContractIn,
  parseOutsideContracts,
} from '../lib/stellar/deployment.ts';
import { loadOutsideContract, loadOutsideContracts } from '../lib/stellar/server.ts';

const contractAt = (fill) => StrKey.encodeContract(Buffer.alloc(32, fill));
const PRICES = contractAt(41);
const ORACLE = contractAt(42);
const SHOP_ID = contractAt(43);
const ACCOUNT = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 44));
const BAD_CHECKSUM = `${PRICES.slice(0, -1)}${PRICES.endsWith('A') ? 'B' : 'A'}`;
const NOTHING_OWN = Object.freeze({ names: [], ids: [] });

const scratch = mkdtempSync(path.join(os.tmpdir(), 'stellar-outside-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let made = 0;

/** A project with a `shop` contract of its own, published at `SHOP_ID`, and `list` as its outside list. */
function project(list) {
  made += 1;
  const root = path.join(scratch, `p${made}`);
  mkdirSync(path.join(root, 'contracts', 'shop'), { recursive: true });
  writeFileSync(path.join(root, 'contracts', 'shop', 'Cargo.toml'), '[package]\nname = "shop"\n');
  mkdirSync(path.join(root, 'stellar', 'contracts'), { recursive: true });
  const record = { contractId: SHOP_ID, publishedAt: '2026-11-29T10:00:00Z', wasmSha256: 'a'.repeat(64), checked: false };
  writeFileSync(path.join(root, 'stellar', 'contracts', 'shop.json'), JSON.stringify(record));
  if (list !== undefined) writeFileSync(path.join(root, OUTSIDE_CONTRACTS_FILE), typeof list === 'string' || Buffer.isBuffer(list) ? list : JSON.stringify(list));
  return root;
}

const LINKS_REFUSED = 'this folder refuses new links, as the box Tellop runs checks in does; this case runs where links can be made';

function linkMade(target, at) {
  try {
    symlinkSync(target, at);
    return true;
  } catch (error) {
    if (error?.code === 'EPERM') return false;
    throw error;
  }
}

test('the limits and the test money are the ones Tellop reads by', () => {
  assert.equal(OUTSIDE_CONTRACTS_FILE, 'stellar/outside-contracts.json');
  assert.equal(OUTSIDE_CONTRACTS_MOST, 16);
  assert.equal(OUTSIDE_CONTRACTS_MAX_BYTES, 8192);
  assert.equal(TEST_MONEY_CONTRACT, Asset.native().contractId(Networks.TESTNET));
});

test('a listed name answers its address; a name the list does not hold, or no list at all, answers none', async () => {
  const root = project({ 'price-feed': PRICES, oracle: ORACLE });
  assert.deepEqual(await loadOutsideContract('price-feed', root), { listed: true, contractId: PRICES });
  assert.deepEqual(await loadOutsideContract('oracle', root), { listed: true, contractId: ORACLE });
  assert.deepEqual(await loadOutsideContract('unlisted', root), { listed: false, reason: 'not-listed' });
  assert.deepEqual(await loadOutsideContracts(root), {
    ok: true,
    contracts: [{ name: 'oracle', contractId: ORACLE }, { name: 'price-feed', contractId: PRICES }],
  });
  assert.deepEqual(await loadOutsideContract('price-feed', project()), { listed: false, reason: 'not-listed' });
  assert.deepEqual(await loadOutsideContract('price-feed', path.join(scratch, 'no-such-folder')), { listed: false, reason: 'not-listed' });
});

test('a linked list file and a linked stellar folder each refuse as a link', async (t) => {
  const good = project({ 'price-feed': PRICES });
  assert.deepEqual(await loadOutsideContract('price-feed', good), { listed: true, contractId: PRICES });
  const atName = project();
  if (!linkMade(path.join(good, OUTSIDE_CONTRACTS_FILE), path.join(atName, OUTSIDE_CONTRACTS_FILE))) return t.skip(LINKS_REFUSED);
  assert.deepEqual(await loadOutsideContract('price-feed', atName), { listed: false, reason: 'link' });

  const linkedFolder = path.join(scratch, 'linked-folder');
  mkdirSync(path.join(linkedFolder, 'contracts'), { recursive: true });
  assert.equal(linkMade(path.join(good, 'stellar'), path.join(linkedFolder, 'stellar')), true);
  assert.deepEqual(await loadOutsideContract('price-feed', linkedFolder), { listed: false, reason: 'link' });
});

test('a second name, a folder, a pipe and an oversize file each refuse with their own reason', async () => {
  const good = project({ 'price-feed': PRICES });
  const second = project();
  linkSync(path.join(good, OUTSIDE_CONTRACTS_FILE), path.join(second, OUTSIDE_CONTRACTS_FILE));
  assert.deepEqual(await loadOutsideContract('price-feed', second), { listed: false, reason: 'link' });

  const folder = project();
  mkdirSync(path.join(folder, OUTSIDE_CONTRACTS_FILE));
  assert.deepEqual(await loadOutsideContract('price-feed', folder), { listed: false, reason: 'not-a-file' });

  const pipe = project();
  execFileSync('mkfifo', [path.join(pipe, OUTSIDE_CONTRACTS_FILE)]);
  assert.deepEqual(await loadOutsideContract('price-feed', pipe), { listed: false, reason: 'not-a-file' });

  // Exactly at the cap is read; one byte more is not, however good its words.
  const words = JSON.stringify({ 'price-feed': PRICES });
  const atCap = project(words.padEnd(OUTSIDE_CONTRACTS_MAX_BYTES, ' '));
  assert.deepEqual(await loadOutsideContract('price-feed', atCap), { listed: true, contractId: PRICES });
  const over = project(words.padEnd(OUTSIDE_CONTRACTS_MAX_BYTES + 1, ' '));
  assert.deepEqual(await loadOutsideContract('price-feed', over), { listed: false, reason: 'too-large' });
});

test('words that are not exactly the file, or not a flat object, refuse', async () => {
  const words = JSON.stringify({ 'price-feed': PRICES });
  assert.deepEqual(await loadOutsideContract('price-feed', project(`﻿${words}`)), { listed: false, reason: 'not-json' });
  const badUtf8 = Buffer.concat([Buffer.from('{"price-feed": "'), Buffer.from([0xff]), Buffer.from(`", "oracle": "${ORACLE}"}`)]);
  assert.deepEqual(await loadOutsideContract('oracle', project(badUtf8)), { listed: false, reason: 'not-json' });
  assert.deepEqual(await loadOutsideContract('price-feed', project('{')), { listed: false, reason: 'not-json' });
  for (const text of ['[]', 'null', '"x"', '5']) {
    assert.deepEqual(parseOutsideContracts(text, NOTHING_OWN), { ok: false, reason: 'not-an-object' }, text);
  }
});

test('one wrong entry refuses every name of the list, with the first problem in the file', async () => {
  const sixteen = Object.fromEntries(Array.from({ length: 16 }, (_, at) => [`feed-${at}`, contractAt(100 + at)]));
  assert.equal(parseOutsideContracts(JSON.stringify(sixteen), NOTHING_OWN).ok, true);
  const rows = [
    [{ ...sixteen, extra: PRICES }, 'too-many'],
    [{ 'price-feed': PRICES, 'tel-lop-feed': ORACLE }, 'tellop-name'],
    [{ 'price-feed': PRICES, Oracle: ORACLE }, 'bad-name'],
    [{ 'price-feed': PRICES, constructor: ORACLE }, 'bad-name'],
    [JSON.parse(`{"price-feed": "${PRICES}", "__proto__": "${ORACLE}"}`), 'bad-name'],
    [{ 'price-feed': PRICES, shop: ORACLE }, 'own-name'],
    [{ 'price-feed': PRICES, oracle: 5 }, 'not-text'],
    [{ 'price-feed': PRICES, oracle: { address: ORACLE } }, 'not-text'],
    [{ 'price-feed': PRICES, oracle: 'app-account' }, 'app-account'],
    [{ 'price-feed': PRICES, oracle: ACCOUNT }, 'app-account'],
    [{ 'price-feed': PRICES, oracle: StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 45)) }, 'not-a-contract'],
    [{ 'price-feed': PRICES, oracle: ORACLE.toLowerCase() }, 'not-a-contract'],
    [{ 'price-feed': PRICES, oracle: BAD_CHECKSUM }, 'bad-checksum'],
    [{ 'price-feed': PRICES, oracle: TEST_MONEY_CONTRACT }, 'test-money'],
    [{ 'price-feed': PRICES, oracle: SHOP_ID }, 'own-id'],
    [{ 'price-feed': PRICES, oracle: PRICES }, 'same-address'],
  ];
  for (const [list, reason] of rows) {
    const root = project(list);
    // The app's account, as Tellop's record of the published fundraiser names it.
    const deployment = { network: 'testnet', contractId: contractAt(46), accountAddress: ACCOUNT, wasmSha256: 'b'.repeat(64), publishedAt: '2026-11-29T10:00:00Z', transactions: { upload: 'c'.repeat(64), create: 'd'.repeat(64) } };
    writeFileSync(path.join(root, 'stellar', 'deployment.json'), JSON.stringify(deployment));
    for (const name of ['price-feed', 'oracle', 'unlisted']) {
      assert.deepEqual(await loadOutsideContract(name, root), { listed: false, reason }, `${reason}: ${name}`);
    }
  }
  // The same words with nothing of the app's own beside them: names and addresses that were its own now pass.
  assert.deepEqual(outsideContractIn(parseOutsideContracts(JSON.stringify({ shop: SHOP_ID }), NOTHING_OWN), 'shop'), { listed: true, contractId: SHOP_ID });
});

test('a list that grows after it was measured is read to one byte past the cap, never whole, and refuses as too-large', async () => {
  const root = project({ 'price-feed': PRICES });
  const file = path.join(root, OUTSIDE_CONTRACTS_FILE);
  // Every open file's methods, watched: the list grows just after the reader measures what it opened.
  const probe = await open(file, 'r');
  const handles = Object.getPrototypeOf(probe);
  await probe.close();
  const { stat, read, readFile } = handles;
  let grow = true;
  let wholeReads = 0;
  let bytesRead = 0;
  handles.stat = async function (...args) {
    const measured = await stat.apply(this, args);
    if (grow) {
      grow = false;
      appendFileSync(file, ' '.repeat(4 * OUTSIDE_CONTRACTS_MAX_BYTES));
    }
    return measured;
  };
  handles.read = async function (...args) {
    const answer = await read.apply(this, args);
    bytesRead += answer.bytesRead;
    return answer;
  };
  handles.readFile = async function (...args) {
    wholeReads += 1;
    return readFile.apply(this, args);
  };
  try {
    const reading = await loadOutsideContract('price-feed', root);
    assert.deepEqual({ reading, grew: !grow, wholeReads, bounded: bytesRead <= OUTSIDE_CONTRACTS_MAX_BYTES + 1, reached: bytesRead > OUTSIDE_CONTRACTS_MAX_BYTES },
      { reading: { listed: false, reason: 'too-large' }, grew: true, wholeReads: 0, bounded: true, reached: true });
  } finally {
    Object.assign(handles, { stat, read, readFile });
  }
});
