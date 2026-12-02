/**
 * Any other contract the app has, against the same stand-in RPC service as the
 * fundraiser's checks.
 *
 * Held here: a contract's record, `stellar/contracts/<name>.json`, counts only
 * in its exact shape (a valid contract address, a real UTC time, a 64-character
 * hash, `checked` true or false, not one key more or less), and is found only by
 * a name a contract folder can have; a read is one read-only simulation under
 * the all-zero account; a call is prepared from a recorded simulation into
 * exactly the call asked for; every argument type is converted the way the
 * Stellar SDK converts it, and anything outside the set is refused before the
 * service is asked, an address too as `invalid-value`; a call that needs any
 * signature but the sending wallet's is refused before anything is signed; a
 * contract's numbered refusal comes back as
 * `call-refused` with its number, never under one of the fundraiser's names;
 * a signed call is sent through the fundraiser's own sender; and every reason
 * these calls gave reads, in both languages, as words about the contract,
 * never the fundraiser's.
 *
 * Nothing reaches the network.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import { PROBLEM_MESSAGE_KEYS, problemWords } from '../app/stellar-problems.ts';
import * as contract from '../lib/stellar/contract.ts';
import { MAX_FILE_BYTES, contractRecordPath, parseContractRecord } from '../lib/stellar/deployment.ts';
import { READ_ONLY_SOURCE, sendSigned } from '../lib/stellar/fundraiser.ts';
import * as library from '../lib/stellar/index.ts';
import { loadContractRecord } from '../lib/stellar/server.ts';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  RPC,
  TESTNET_NAME,
  WALLET,
  captureConsole,
  diagnosticContractError,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  noLedgerEntries,
  readBack,
  scAddress,
  scI128,
  sendAnswer,
  signAs,
  simulationError,
  simulationSuccess,
  sorobanData,
  sourceAccountSignatureEntry,
  transactionAnswer,
} from './fixtures/stellar/fake-network.mjs';

/** Every reason the calls in this file answered, for the check on their words at its end. */
const REASONS_GIVEN = new Set();

function noting(call) {
  return async (...args) => {
    const answer = await call(...args);
    if (answer.ok === false) REASONS_GIVEN.add(answer.reason);
    return answer;
  };
}

const readContract = noting(contract.readContract);
const prepareCall = noting(contract.prepareCall);
const sendCall = noting(contract.sendCall);

const ME = WALLET.publicKey();
const WASM ='a7c3e1f20b4d5968e7f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f7';

/* ------------------------------------------------------------------------ */
/* The record                                                               */
/* ------------------------------------------------------------------------ */

function record(overrides = {}) {
  return { contractId: CONTRACT_ID, publishedAt: '2026-10-23T09:41:07.512Z', wasmSha256: WASM, checked: false, ...overrides };
}

const text = (value) => JSON.stringify(value);

test("a contract's record of the exact shape Tellop writes is a published contract, checked or not", () => {
  assert.deepEqual(parseContractRecord(text(record())), { published: true, ...record() });
  assert.deepEqual(parseContractRecord(text(record({ checked: true }))), { published: true, ...record({ checked: true }) });
  assert.equal(parseContractRecord(`${JSON.stringify(record({ publishedAt: '2026-10-23T09:41:07Z' }), null, 2)}\n`).published, true);
});

test('no record, or not a record of exactly this shape, is "not published", with the reason', () => {
  const { checked, ...withoutChecked } = record();
  const cases = [
    [null, 'missing'],
    [undefined, 'missing'],
    ['{"contractId":', 'not-json'],
    [' '.repeat(MAX_FILE_BYTES + 1), 'too-large'],
    [text([record()]), 'not-an-object'],
    [text('published'), 'not-an-object'],
    ['null', 'not-an-object'],
    [text(record({ extra: true })), 'unexpected-keys'],
    // The fundraiser's own record has a network; this one has none.
    [text(record({ network: 'testnet' })), 'unexpected-keys'],
    [text(withoutChecked), 'missing-keys'],
    [text(record({ contractId: ME })), 'bad-contract-id'],
    [text(record({ contractId: CONTRACT_ID.toLowerCase() })), 'bad-contract-id'],
    [text(record({ contractId: `${CONTRACT_ID.slice(0, -1)}A` })), 'bad-contract-id'],
    [text(record({ contractId: `${CONTRACT_ID}A` })), 'bad-contract-id'],
    [text(record({ publishedAt: 'today' })), 'bad-published-at'],
    [text(record({ publishedAt: '2026-02-30T10:00:00Z' })), 'bad-published-at'],
    [text(record({ publishedAt: '2026-10-23T12:41:07+03:00' })), 'bad-published-at'],
    [text(record({ publishedAt: 1792748467 })), 'bad-published-at'],
    [text(record({ wasmSha256: WASM.toUpperCase() })), 'bad-wasm-hash'],
    [text(record({ wasmSha256: WASM.slice(1) })), 'bad-wasm-hash'],
    [text(record({ wasmSha256: `${WASM}0` })), 'bad-wasm-hash'],
    [text(record({ checked: 'true' })), 'bad-checked'],
    [text(record({ checked: 1 })), 'bad-checked'],
    [text(record({ checked: null })), 'bad-checked'],
  ];
  for (const [given, reason] of cases) {
    assert.deepEqual(parseContractRecord(given), { published: false, reason }, String(given).slice(0, 80));
  }
});

test("a contract's record is found by its folder name, and a name no folder can have is refused", () => {
  assert.equal(contractRecordPath('counter'), 'stellar/contracts/counter.json');
  // Near the refused names below, but none of them: the save check keeps these, and none holds the word `tellop`.
  const near = ['console', 'auxiliary', 'nullable', 'com10', 'lpt', 'my-secret', 'service', 'credit', 'prototypes', 'secretary', 'credentialing'];
  near.push('tell-loop', 'tel-op', 'lollipop');
  for (const name of ['a', 'my-counter-2', `a${'b'.repeat(39)}`, ...near]) {
    assert.equal(contractRecordPath(name), `stellar/contracts/${name}.json`, name);
  }
  const bad = ['', 'Counter', '1counter', '-counter', '_counter', 'my_counter', 'my.counter', 'my/counter', '../deployment', 'sayaç'];
  bad.push(`a${'b'.repeat(40)}`, ' counter', 'counter ', 'counter\n', 'counter.values', 7, null, undefined);
  // Names a plain object already has, and names the save check refuses as a file's.
  bad.push('constructor', 'prototype', 'secret', 'secrets', 'secret-santa', 'secrets-box', 'credential', 'credentials', 'credentials-box');
  bad.push('service-account', 'service-accounts', 'con', 'prn', 'aux', 'nul', 'com0', 'com1', 'com9', 'lpt0', 'lpt1', 'lpt9');
  // Names that hold `tellop`, dashes aside: the Stellar page shows the name as words, never as Tellop's own.
  bad.push('tellop', 'tel-lop', 'checked-by-tellop', 'tellop-badges', 'my-tellop2');
  for (const name of bad) assert.equal(contractRecordPath(name), null, JSON.stringify(name));
});

/* The same checks, on real files. */

const scratch = mkdtempSync(path.join(os.tmpdir(), 'stellar-contracts-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

function project(name) {
  const root = path.join(scratch, name);
  mkdirSync(path.join(root, 'stellar', 'contracts'), { recursive: true });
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

test("a contract's record on disk is read and checked like its contents", async () => {
  const root = project('published');
  writeFileSync(path.join(root, 'stellar', 'contracts', 'counter.json'), `${JSON.stringify(record(), null, 2)}\n`);
  assert.deepEqual(await loadContractRecord('counter', root), { published: true, ...record() });
  assert.deepEqual(await loadContractRecord('other', root), { published: false, reason: 'missing' });
  assert.deepEqual(await loadContractRecord('counter', path.join(scratch, 'no-such-folder')), { published: false, reason: 'missing' });

  const broken = project('broken');
  writeFileSync(path.join(broken, 'stellar', 'contracts', 'counter.json'), '{ "contractId": ');
  assert.deepEqual(await loadContractRecord('counter', broken), { published: false, reason: 'not-json' });

  const folder = project('folder');
  mkdirSync(path.join(folder, 'stellar', 'contracts', 'counter.json'));
  assert.deepEqual(await loadContractRecord('counter', folder), { published: false, reason: 'missing' });

  const huge = project('huge');
  writeFileSync(path.join(huge, 'stellar', 'contracts', 'counter.json'), ' '.repeat(MAX_FILE_BYTES + 1));
  assert.deepEqual(await loadContractRecord('counter', huge), { published: false, reason: 'too-large' });
});

test("a contract's record reached through a link reads as missing", async (t) => {
  const root = project('link-target');
  writeFileSync(path.join(root, 'stellar', 'contracts', 'counter.json'), `${JSON.stringify(record(), null, 2)}\n`);
  assert.deepEqual(await loadContractRecord('counter', root), { published: true, ...record() });
  const linked = project('linked');
  if (!linkMade(path.join(root, 'stellar', 'contracts', 'counter.json'), path.join(linked, 'stellar', 'contracts', 'counter.json'))) return t.skip(LINKS_REFUSED);
  assert.deepEqual(await loadContractRecord('counter', linked), { published: false, reason: 'missing' });
});

test('a name no contract folder can have reads nothing, even where a good record sits', async () => {
  const root = project('bad-names');
  // A good record where `../deployment` and `Counter` would lead, so only the name can refuse.
  writeFileSync(path.join(root, 'stellar', 'deployment.json'), text(record()));
  writeFileSync(path.join(root, 'stellar', 'contracts', 'Counter.json'), text(record()));
  for (const name of ['../deployment', 'Counter', '']) {
    assert.deepEqual(await loadContractRecord(name, root), { published: false, reason: 'bad-name' }, name);
  }
});

test("the library's index offers the contract calls and the record checks, and not the server's reader", () => {
  for (const name of ['readContract', 'prepareCall', 'sendCall', 'contractRecordPath', 'parseContractRecord']) {
    assert.equal(typeof library[name], 'function', name);
  }
  assert.equal('loadContractRecord' in library, false);
  for (const inside of ['connect', 'simulate', 'call', 'prepare']) assert.equal(inside in library, false, inside);
});

/* ------------------------------------------------------------------------ */
/* Reading                                                                  */
/* ------------------------------------------------------------------------ */

async function withNetwork(check) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    await check(network);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
}

/** The promises every request to the RPC service keeps (the same as the fundraiser's). */
function assertRpcRequest(request, method) {
  assert.equal(request.url, RPC);
  assert.equal(request.method, 'POST');
  assert.equal(request.json.method, method);
  assert.deepEqual(Object.keys(request.headers), ['content-type'], 'no identifying headers, nothing but the JSON body type');
  assert.equal(request.credentials, 'omit');
  assert.equal(request.referrerPolicy, 'no-referrer');
}

const xdrOf = (values) => values.map((value) => value.toXDR('base64'));

/** One argument of every type, at the edges of each number's range, and what the SDK makes of each. */
const EVERY_TYPE = [
  [{ type: 'address', value: ME }, scAddress(ME)],
  [{ type: 'address', value: CONTRACT_ID }, scAddress(CONTRACT_ID)],
  [
    { type: 'i128', value: '-170141183460469231731687303715884105728' },
    nativeToScVal(BigInt('-170141183460469231731687303715884105728'), { type: 'i128' }),
  ],
  [{ type: 'i128', value: BigInt('170141183460469231731687303715884105727') }, nativeToScVal(BigInt('170141183460469231731687303715884105727'), { type: 'i128' })],
  [{ type: 'i128', value: '0' }, scI128(0)],
  [{ type: 'u64', value: '18446744073709551615' }, nativeToScVal(BigInt('18446744073709551615'), { type: 'u64' })],
  [{ type: 'u32', value: '4294967295' }, xdr.ScVal.scvU32(4_294_967_295)],
  [{ type: 'u32', value: BigInt(7) }, xdr.ScVal.scvU32(7)],
  [{ type: 'bool', value: true }, xdr.ScVal.scvBool(true)],
  [{ type: 'bool', value: false }, xdr.ScVal.scvBool(false)],
  [{ type: 'string', value: 'Merhaba dünya' }, xdr.ScVal.scvString('Merhaba dünya')],
  [{ type: 'symbol', value: 'Open_2' }, xdr.ScVal.scvSymbol('Open_2')],
];

test('a read is one read-only simulation of exactly the call asked for, nothing signed', async () => {
  await withNetwork(async (network) => {
    network.rpc('simulateTransaction', () => simulationSuccess(scI128(41)));
    const args = EVERY_TYPE.map(([argument]) => argument);
    assert.deepEqual(await readContract(CONTRACT_ID, 'get_count', args, ENDPOINTS), { ok: true, value: BigInt(41) });
    assert.equal(network.requests.length, 1);
    assertRpcRequest(network.requests[0], 'simulateTransaction');
    const simulated = readBack(network.requests[0].json.params.transaction);
    assert.equal(simulated.networkPassphrase, TESTNET_NAME);
    assert.equal(simulated.source, READ_ONLY_SOURCE);
    assert.equal(simulated.signatures.length, 0);
    const call = invocationOf(simulated);
    assert.equal(call.contract, CONTRACT_ID);
    assert.equal(call.name, 'get_count');
    assert.deepEqual(xdrOf(call.args), xdrOf(EVERY_TYPE.map(([, value]) => value)));
  });
});

test('an answer comes back as the SDK reads it, and no arguments means none', async () => {
  const answers = [
    [xdr.ScVal.scvU32(3), 3],
    [scAddress(FRIEND.publicKey()), FRIEND.publicKey()],
    [xdr.ScVal.scvString('açık'), 'açık'],
    [xdr.ScVal.scvVoid(), null],
    [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Open')]), ['Open']],
  ];
  for (const [returned, value] of answers) {
    await withNetwork(async (network) => {
      network.rpc('simulateTransaction', (params) => {
        assert.deepEqual(invocationOf(readBack(params.transaction)).args, []);
        return simulationSuccess(returned);
      });
      assert.deepEqual(await readContract(CONTRACT_ID, 'state', undefined, ENDPOINTS), { ok: true, value });
    });
  }
});

/** Arguments outside the set, each with the reason it is refused. */
const REFUSED_ARGUMENTS = [
  // An address argument too: the fundraiser's `invalid-address` words speak of a wallet.
  [[{ type: 'address', value: ME.toLowerCase() }], 'invalid-value'],
  [[{ type: 'address', value: `${ME.slice(0, -1)}A` }], 'invalid-value'],
  [[{ type: 'address', value: `${CONTRACT_ID.slice(0, -1)}A` }], 'invalid-value'],
  [[{ type: 'address', value: 'app-account' }], 'invalid-value'],
  [[{ type: 'address' }], 'invalid-value'],
  [[{ type: 'i128', value: 12 }], 'invalid-value'],
  [[{ type: 'i128', value: '1.5' }], 'invalid-value'],
  [[{ type: 'i128', value: '01' }], 'invalid-value'],
  [[{ type: 'i128', value: '-0' }], 'invalid-value'],
  [[{ type: 'i128', value: '+1' }], 'invalid-value'],
  [[{ type: 'i128', value: ' 1' }], 'invalid-value'],
  [[{ type: 'i128', value: '1e3' }], 'invalid-value'],
  [[{ type: 'i128', value: '' }], 'invalid-value'],
  [[{ type: 'i128', value: '170141183460469231731687303715884105728' }], 'invalid-value'],
  [[{ type: 'i128', value: BigInt('-170141183460469231731687303715884105729') }], 'invalid-value'],
  [[{ type: 'u64', value: '-1' }], 'invalid-value'],
  [[{ type: 'u64', value: '18446744073709551616' }], 'invalid-value'],
  [[{ type: 'u32', value: '4294967296' }], 'invalid-value'],
  [[{ type: 'u32', value: BigInt(-1) }], 'invalid-value'],
  [[{ type: 'bool', value: 'true' }], 'invalid-value'],
  [[{ type: 'bool', value: 1 }], 'invalid-value'],
  [[{ type: 'string', value: 5 }], 'invalid-value'],
  [[{ type: 'symbol', value: 'has space' }], 'invalid-value'],
  [[{ type: 'symbol', value: 'a'.repeat(33) }], 'invalid-value'],
  [[{ type: 'symbol', value: 'şey' }], 'invalid-value'],
  [[{ type: 'bytes', value: '00ff' }], 'invalid-value'],
  [[{ type: 'vec', value: [] }], 'invalid-value'],
  [[{ type: 'i64', value: '1' }], 'invalid-value'],
  [[{ value: '1' }], 'invalid-value'],
  [[null], 'invalid-value'],
  [[ME], 'invalid-value'],
  [[[{ type: 'bool', value: true }]], 'invalid-value'],
  // One good argument does not carry a bad one.
  [[{ type: 'bool', value: true }, { type: 'u32', value: '1.0' }], 'invalid-value'],
  ['get', 'invalid-value'],
  [{ type: 'bool', value: true }, 'invalid-value'],
];

const REFUSED_NAMES = ['', 'has space', 'get-count', 'a'.repeat(33), 'sayı', 7, null];

test('a wrong contract, call name or argument is refused before the service is asked', async () => {
  await withNetwork(async (network) => {
    for (const bad of [ME, CONTRACT_ID.toLowerCase(), '', `${CONTRACT_ID}x`]) {
      assert.deepEqual(await readContract(bad, 'get', [], ENDPOINTS), { ok: false, reason: 'not-a-contract-address' });
    }
    for (const name of REFUSED_NAMES) {
      assert.deepEqual(await readContract(CONTRACT_ID, name, [], ENDPOINTS), { ok: false, reason: 'no-such-call' }, String(name));
    }
    for (const [args, reason] of REFUSED_ARGUMENTS) {
      assert.deepEqual(await readContract(CONTRACT_ID, 'get', args, ENDPOINTS), { ok: false, reason }, JSON.stringify(args, (_, v) => (typeof v === 'bigint' ? `${v}n` : v)));
    }
    assert.equal(network.requests.length, 0);
  });
});

test("a contract's numbered refusal is call-refused with its number, never one of the fundraiser's names", async () => {
  // 103 is the fundraiser's "ended" and 10 the test money contract's "not enough": here they are this contract's own.
  for (const code of [1, 10, 103, 999]) {
    await withNetwork(async (network) => {
      network.rpc('simulateTransaction', () => simulationError(`Error(Contract, #${code})`));
      assert.deepEqual(await readContract(CONTRACT_ID, 'get', [], ENDPOINTS), { ok: false, reason: 'call-refused', code });
    });
  }
  await withNetwork(async (network) => {
    network.rpc('simulateTransaction', () => simulationError('Error(WasmVm, InvalidAction)', { events: [diagnosticContractError(108)] }));
    assert.deepEqual(await readContract(CONTRACT_ID, 'get', [], ENDPOINTS), { ok: false, reason: 'call-refused', code: 108 });
  });
});

test('a missing contract, a missing call and an unreachable or confused service are named, not thrown', async () => {
  const cases = [
    [() => simulationError('Error(Storage, MissingValue)'), 'contract-not-found'],
    [() => simulationError('Error(WasmVm, MissingValue)'), 'no-such-call'],
    [() => simulationError('Error(Budget, ExceededLimit)'), 'unexpected-answer'],
    [() => Promise.reject(new TypeError('fetch failed')), 'unreachable'],
    [() => new Response('slow down', { status: 429 }), 'busy'],
    [() => ({ rpcError: { code: -32602, message: 'invalid parameters' } }), 'unexpected-answer'],
  ];
  for (const [answer, reason] of cases) {
    await withNetwork(async (network) => {
      network.rpc('simulateTransaction', answer);
      assert.deepEqual(await readContract(CONTRACT_ID, 'get', [], ENDPOINTS), { ok: false, reason });
    });
  }
});

/* ------------------------------------------------------------------------ */
/* Preparing and sending                                                    */
/* ------------------------------------------------------------------------ */

/** Answers the account lookup and a successful simulation of any call, recording what was simulated. */
function answerPrepare(network, { signatureEntries = () => [], extra = {} } = {}) {
  const simulated = [];
  network.rpc('getLedgerEntries', (params) => {
    const key = xdr.LedgerKey.fromXDR(params.keys[0], 'base64');
    assert.equal(key.account().accountId().toXDR('base64'), WALLET.xdrAccountId().toXDR('base64'));
    return ledgerEntriesForAccount(WALLET, '4294967296');
  });
  network.rpc('simulateTransaction', (params) => {
    const transaction = readBack(params.transaction);
    simulated.push(transaction);
    const { name, args } = invocationOf(transaction);
    return { ...simulationSuccess(xdr.ScVal.scvVoid(), { authEntries: signatureEntries(name, args) }), ...extra };
  });
  return simulated;
}

test('a call is prepared from a recorded simulation into exactly the call asked for, for the wallet to sign', async () => {
  await withNetwork(async (network) => {
    const simulated = answerPrepare(network, {
      signatureEntries: (name, args) => [sourceAccountSignatureEntry(CONTRACT_ID, name, args)],
    });
    const args = [{ type: 'address', value: ME }, { type: 'i128', value: '125000000' }, { type: 'symbol', value: 'gift' }];
    const prepared = await prepareCall(CONTRACT_ID, 'pledge', args, ME, ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));

    assert.equal(simulated.length, 1);
    assert.equal(simulated[0].source, ME);
    assert.equal(simulated[0].fee, '100');
    assert.deepEqual(invocationOf(simulated[0]).authEntries, []);

    const change = readBack(prepared.xdr);
    assert.equal(change.networkPassphrase, TESTNET_NAME);
    assert.equal(change.source, ME);
    assert.equal(change.sequence, '4294967297');
    assert.equal(change.signatures.length, 0);
    assert.equal(change.fee, String(100 + 51_234));
    const { contract, name, args: sent, authEntries } = invocationOf(change);
    assert.equal(contract, CONTRACT_ID);
    assert.equal(name, 'pledge');
    assert.deepEqual(xdrOf(sent), xdrOf([scAddress(ME), scI128(125_000_000), xdr.ScVal.scvSymbol('gift')]));
    assert.equal(authEntries.length, 1);
    assert.equal(authEntries[0].credentials().switch().name, 'sorobanCredentialsSourceAccount');

    const [lookup, simulation] = network.requests;
    assertRpcRequest(lookup, 'getLedgerEntries');
    assertRpcRequest(simulation, 'simulateTransaction');
  });
});

test('a wrong contract, wallet, call name or argument is refused before the service is asked', async () => {
  await withNetwork(async (network) => {
    assert.deepEqual(await prepareCall(ME, 'pledge', [], ME, ENDPOINTS), { ok: false, reason: 'not-a-contract-address' });
    for (const source of [CONTRACT_ID, ME.toLowerCase(), '', undefined]) {
      assert.deepEqual(await prepareCall(CONTRACT_ID, 'pledge', [], source, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    }
    for (const name of REFUSED_NAMES) {
      assert.deepEqual(await prepareCall(CONTRACT_ID, name, [], ME, ENDPOINTS), { ok: false, reason: 'no-such-call' });
    }
    for (const [args, reason] of REFUSED_ARGUMENTS) {
      assert.deepEqual(await prepareCall(CONTRACT_ID, 'pledge', args, ME, ENDPOINTS), { ok: false, reason });
    }
    assert.equal(network.requests.length, 0);
  });
});

test('a wallet with no test money yet, a refusal and stored data to restore are named before anything is signed', async () => {
  await withNetwork(async (network) => {
    network.rpc('getLedgerEntries', () => noLedgerEntries());
    assert.deepEqual(await prepareCall(CONTRACT_ID, 'pledge', [], ME, ENDPOINTS), { ok: false, reason: 'not-funded' });
    assert.deepEqual(network.requests.map((request) => request.json.method), ['getLedgerEntries']);
  });
  for (const code of [10, 107]) {
    await withNetwork(async (network) => {
      network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(WALLET));
      network.rpc('simulateTransaction', () => simulationError(`Error(Contract, #${code})`));
      assert.deepEqual(await prepareCall(CONTRACT_ID, 'pledge', [], ME, ENDPOINTS), { ok: false, reason: 'call-refused', code });
    });
  }
  for (const [hostError, reason] of [
    ['Error(Storage, MissingValue)', 'contract-not-found'],
    ['Error(WasmVm, MissingValue)', 'no-such-call'],
  ]) {
    await withNetwork(async (network) => {
      network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(WALLET));
      network.rpc('simulateTransaction', () => simulationError(hostError));
      assert.deepEqual(await prepareCall(CONTRACT_ID, 'pledge', [], ME, ENDPOINTS), { ok: false, reason });
    });
  }
  await withNetwork(async (network) => {
    answerPrepare(network, { extra: { restorePreamble: { minResourceFee: '1000', transactionData: sorobanData('1000').toXDR('base64') } } });
    assert.deepEqual(await prepareCall(CONTRACT_ID, 'pledge', [], ME, ENDPOINTS), { ok: false, reason: 'contract-archived' });
  });
});

/** An entry asking `address` itself to sign `name`, as the network gives one for any address but the sender. */
function addressSignatureEntry(address, name, args) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce: new xdr.Int64(7),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: sourceAccountSignatureEntry(CONTRACT_ID, name, args).rootInvocation(),
  });
}

test("a call that needs another wallet's signature is refused before the person signs or pays", async () => {
  const cases = [
    ['another wallet alone', (name, args) => [addressSignatureEntry(FRIEND.publicKey(), name, args)]],
    [
      "another wallet beside the sender's own",
      (name, args) => [sourceAccountSignatureEntry(CONTRACT_ID, name, args), addressSignatureEntry(FRIEND.publicKey(), name, args)],
    ],
    // The wallet signs the call itself, never such an entry, even one naming the sender.
    ['the sender named as an address', (name, args) => [addressSignatureEntry(ME, name, args)]],
    ['a contract', (name, args) => [addressSignatureEntry(CONTRACT_ID, name, args)]],
  ];
  for (const [label, signatureEntries] of cases) {
    await withNetwork(async (network) => {
      answerPrepare(network, { signatureEntries });
      const args = [{ type: 'address', value: FRIEND.publicKey() }, { type: 'i128', value: '5' }];
      assert.deepEqual(await prepareCall(CONTRACT_ID, 'transfer', args, ME, ENDPOINTS), { ok: false, reason: 'needs-another-signature' }, label);
      assert.deepEqual(network.requests.map((request) => request.json.method), ['getLedgerEntries', 'simulateTransaction'], label);
    });
  }
});

/** A call prepared against the stand-in and signed by the wallet, for the test network. */
async function signedCall() {
  const setup = installFakeNetwork();
  try {
    answerPrepare(setup, { signatureEntries: (name, args) => [sourceAccountSignatureEntry(CONTRACT_ID, name, args)] });
    const prepared = await prepareCall(CONTRACT_ID, 'pledge', [{ type: 'u32', value: '5' }], ME, ENDPOINTS);
    assert.equal(prepared.ok, true);
    return { unsignedXdr: prepared.xdr, signedXdr: signAs(WALLET, prepared.xdr), hash: readBack(prepared.xdr).hash().toString('hex') };
  } finally {
    setup.restore();
  }
}

test('a signed call is sent once and checked on until the network confirms it', async () => {
  const { signedXdr, hash } = await signedCall();
  await withNetwork(async (network) => {
    network.rpc('sendTransaction', (params) => {
      assert.equal(params.transaction, signedXdr);
      return sendAnswer('PENDING', hash);
    });
    const answers = ['NOT_FOUND', 'SUCCESS'];
    network.rpc('getTransaction', () => transactionAnswer(answers.shift(), hash, {}));
    assert.deepEqual(await sendCall(signedXdr, ENDPOINTS), { ok: true, hash, status: 'success' });
    assert.deepEqual(network.requests.map((request) => request.json.method), ['sendTransaction', 'getTransaction', 'getTransaction']);
  });
});

test("a call the contract refused on the network is call-refused with its number; the fundraiser's sender still names its own", async () => {
  const { signedXdr, hash } = await signedCall();
  const failed = (network) => {
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () =>
      transactionAnswer('FAILED', hash, { diagnosticEventsXdr: [diagnosticContractError(103).toXDR('base64')] }),
    );
  };
  await withNetwork(async (network) => {
    failed(network);
    assert.deepEqual(await sendCall(signedXdr, ENDPOINTS), { ok: false, status: 'failed', hash, reason: 'call-refused', code: 103 });
  });
  await withNetwork(async (network) => {
    failed(network);
    assert.deepEqual(await sendSigned(signedXdr, ENDPOINTS), { ok: false, status: 'failed', hash, reason: 'ended', code: 103 });
  });
});

test("everything else is the fundraiser's sender's own answer", async () => {
  const { unsignedXdr, signedXdr, hash } = await signedCall();
  await withNetwork(async (network) => {
    for (const [candidate, reason] of [
      [unsignedXdr, 'not-signed-for-testnet'],
      [signAs(FRIEND, unsignedXdr), 'not-signed-for-testnet'],
      ['', 'not-a-transaction'],
    ]) {
      assert.deepEqual(await sendCall(candidate, ENDPOINTS), { ok: false, status: 'not-sent', reason });
    }
    assert.equal(network.requests.length, 0);
  });
  await withNetwork(async (network) => {
    network.rpc('sendTransaction', () => sendAnswer('TRY_AGAIN_LATER', hash));
    assert.deepEqual(await sendCall(signedXdr, ENDPOINTS), { ok: false, status: 'not-sent', reason: 'busy', hash });
  });
});

/** The network's result for a call that failed where the contract runs, as `outcome` names it. */
function hostFunctionFailure(outcome) {
  const result = xdr.TransactionResultResult.txFailed([
    xdr.OperationResult.opInner(xdr.OperationResultTr.invokeHostFunction(xdr.InvokeHostFunctionResult[outcome]())),
  ]);
  return new xdr.TransactionResult({ feeCharged: new xdr.Int64(100), result, ext: new xdr.TransactionResultExt(0) }).toXDR('base64');
}

test("a call that failed on the network with no number, or on stored data to restore, is named for this contract; the fundraiser's sender keeps its names", async () => {
  const { signedXdr, hash } = await signedCall();
  const cases = [
    ['invokeHostFunctionTrapped', 'call-refused', 'contract-refused'],
    ['invokeHostFunctionEntryArchived', 'contract-archived', 'archived'],
  ];
  for (const [outcome, forContract, forFundraiser] of cases) {
    for (const [sender, send, reason] of [
      ['sendCall', sendCall, forContract],
      ['sendSigned', sendSigned, forFundraiser],
    ]) {
      await withNetwork(async (network) => {
        network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
        network.rpc('getTransaction', () => transactionAnswer('FAILED', hash, { resultXdr: hostFunctionFailure(outcome) }));
        assert.deepEqual(await send(signedXdr, ENDPOINTS), { ok: false, status: 'failed', hash, reason }, `${sender} ${outcome}`);
      });
    }
  }
});

/* ------------------------------------------------------------------------ */
/* Words                                                                    */
/* ------------------------------------------------------------------------ */

/** Words that speak of the fundraiser, in each language. */
const FUNDRAISER_WORDS = Object.freeze({ en: /fundrais|donat/i, tr: /kampanya|bağış/i });

test("every reason these calls gave reads as words about the contract, never the fundraiser's, in both languages", () => {
  // Run last: the calls above filled REASONS_GIVEN. Non-vacuous: each reason only a contract call gives was among them.
  for (const reason of [
    'not-a-contract-address',
    'invalid-value',
    'no-such-call',
    'contract-not-found',
    'contract-archived',
    'call-refused',
    'needs-another-signature',
  ]) {
    assert.ok(REASONS_GIVEN.has(reason), `no call in this file answered ${reason}`);
  }
  for (const reason of REASONS_GIVEN) {
    assert.ok(Object.hasOwn(PROBLEM_MESSAGE_KEYS, reason), `${reason} has no words of its own`);
    for (const [locale, fundraiser] of Object.entries(FUNDRAISER_WORDS)) {
      const words = problemWords(reason, locale);
      assert.doesNotMatch(words, fundraiser, `${locale} ${reason}`);
    }
  }
});
