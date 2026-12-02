/**
 * The app's calls to its `lantern-duel` contract (`lib/stellar/lantern-duel.ts`),
 * against the kit's stand-in network (`tests/fixtures/stellar/fake-network.mjs`).
 *
 * Held: a read is one read-only call and its answer is checked shape by shape,
 * anything else being `unexpected-answer`; a refusal number reaches the game's
 * own words, 909 to 914 included; `battle_board` gets the player's moves as one
 * `u64`, the very number the contract was given; `start_battle` and
 * `finish_battle` send the right arguments; the cards of a pack, a new battle's
 * board and a recorded result are those read AFTER the change went through,
 * counted by their number, never those of its trial run; a change that went
 * through but cannot be read yet is still one that went through; a change asks
 * the wallet before anything is sent; and the random number a pack or a
 * recorded win sends is fresh each time and uses all 32 bits (review F9, F12).
 *
 * Nothing reaches the network.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { Address, xdr } from '@stellar/stellar-sdk';

import { failureWords } from '../app/duel-view.ts';
import { t } from '../lib/i18n/index.js';
import * as duel from '../lib/stellar/lantern-duel.ts';
import { boardFromAnswer } from '../lib/stellar/lantern-duel.ts';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  WALLET,
  diagnosticContractError,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  sendAnswer,
  signAs,
  simulationError,
  simulationSuccess,
  sourceAccountSignatureEntry,
  transactionAnswer,
} from './fixtures/stellar/fake-network.mjs';

const ME = WALLET.publicKey();
const OWNER = FRIEND.publicKey();
const BATTLES = JSON.parse(readFileSync(new URL('./fixtures/lantern-duel/battles.json', import.meta.url), 'utf8'));

/* Values as the contract returns them. */
const u32 = (n) => xdr.ScVal.scvU32(n);
const u64 = (n) => xdr.ScVal.scvU64(xdr.Uint64.fromString(String(n)));
const vec = (items) => xdr.ScVal.scvVec(items);
const none = () => xdr.ScVal.scvVoid();
/** A struct: a map with its field names as symbols, in the order the network keeps them. */
function struct(fields) {
  return xdr.ScVal.scvMap(
    Object.keys(fields).sort().map((key) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: fields[key] })),
  );
}
const cardVal = ({ id, kind }) => struct({ id: u32(id), kind: u32(kind) });
const shopVal = (overrides = {}) => struct({
  shop_owner: scAddress(OWNER), money_contract: scAddress(CONTRACT_ID), pack_price: u32(5), pack_size: u32(5), cards_made: u32(12), ...overrides,
});
const playerVal = (overrides = {}) => struct({
  packs: u32(2), battles: u32(3), wins: u32(1), losses: u32(1), draws: u32(1), cards: u32(10), prizes_won: u32(1), battle_open: xdr.ScVal.scvBool(true), ...overrides,
});
const packVal = (number, cards) => struct({ number: u32(number), cards: vec(cards.map(cardVal)) });
/** A fixture's `battle_board` answer as the network gives it: whole numbers, yes or no, and lists of whole numbers. */
function viewVal(view, overrides = {}) {
  const value = (field) => (typeof field === 'boolean' ? xdr.ScVal.scvBool(field) : Array.isArray(field) ? vec(field.map(u32)) : u32(field));
  return struct({ ...Object.fromEntries(Object.entries(view).map(([key, field]) => [key, value(field)])), ...overrides });
}
/** `last_battle`'s answer: by default battle 4, recorded, a win with prize kind 9 as card 777, played with `moves`. */
function battleVal(overrides = {}, moves = BATTLES[9].moves) {
  const packed = moves.reduce((sum, code, at) => sum + BigInt(code) * BigInt(32) ** BigInt(at), BigInt(0));
  return struct({
    number: u32(4), finished: xdr.ScVal.scvBool(true), result: u32(1), prize: u32(9), prize_card: u32(777),
    player_first: xdr.ScVal.scvBool(true), moves: u64(packed), my_cards: vec([41, 42, 43, 44].map(u32)),
    my_kinds: vec(BATTLES[9].my_kinds.map(u32)), their_kinds: vec(BATTLES[9].their_kinds.map(u32)),
    rolls: xdr.ScVal.scvBytes(Buffer.alloc(160, 7)), ...overrides,
  });
}

const TRIAL_PACK = [11, 12, 13, 14, 15].map((id) => ({ id, kind: 1 }));
const REAL_PACK = [11, 12, 13, 14, 15].map((id, at) => ({ id, kind: 20 + at }));

/**
 * The stand-in, answering each simulated call by its name from `reads`: a
 * function of the call's arguments giving the value, or a whole simulation answer.
 */
function network(reads) {
  const net = installFakeNetwork();
  const calls = [];
  net.rpc('getLedgerEntries', () => ledgerEntriesForAccount(WALLET, '4294967296'));
  net.rpc('simulateTransaction', (params) => {
    const call = invocationOf(readBack(params.transaction));
    calls.push(call.name);
    const answer = reads[call.name];
    assert.ok(answer, `nothing answers ${call.name}`);
    const given = answer(call.args);
    if (given instanceof xdr.ScVal) {
      return simulationSuccess(given, { authEntries: [sourceAccountSignatureEntry(CONTRACT_ID, call.name, call.args)] });
    }
    return given;
  });
  return { net, calls };
}

async function withNetwork(reads, check) {
  const { net, calls } = network(reads);
  try {
    await check(net, calls);
    assert.deepEqual(net.unexpected, []);
  } finally {
    net.restore();
  }
}

test('the shop is read once, nothing signed, and its answer comes back in the page’s own names', async () => {
  await withNetwork({ shop_info: () => shopVal() }, async (net, calls) => {
    assert.deepEqual(await duel.readShop(CONTRACT_ID, ENDPOINTS), {
      ok: true,
      shop: { shopOwner: OWNER, moneyContract: CONTRACT_ID, packPrice: 5, packSize: 5, cardsMade: 12 },
    });
    assert.deepEqual(calls, ['shop_info']);
    assert.equal(net.requests.length, 1);
  });
  await withNetwork({ player_info: () => playerVal() }, async () => {
    assert.deepEqual(await duel.readPlayer(CONTRACT_ID, ME, ENDPOINTS), {
      ok: true,
      player: { packs: 2, battles: 3, wins: 1, losses: 1, draws: 1, cards: 10, prizesWon: 1, battleOpen: true },
    });
  });
  await withNetwork({ last_battle: () => battleVal() }, async () => {
    const answer = await duel.readLastBattle(CONTRACT_ID, ME, ENDPOINTS);
    assert.equal(answer.ok, true);
    assert.deepEqual(answer.battle.moves, BATTLES[9].moves);
    assert.deepEqual({ ...answer.battle, moves: undefined, myKinds: undefined, theirKinds: undefined }, {
      number: 4, finished: true, result: 'won', prize: 9, prizeCard: 777, playerFirst: true, myCards: [41, 42, 43, 44],
      moves: undefined, myKinds: undefined, theirKinds: undefined,
    });
  });
  // An open battle: no result yet, no moves kept, no prize.
  await withNetwork({ last_battle: () => battleVal({ finished: xdr.ScVal.scvBool(false), result: u32(0), prize: u32(0), prize_card: u32(0) }, []) }, async () => {
    const answer = await duel.readLastBattle(CONTRACT_ID, ME, ENDPOINTS);
    assert.equal(answer.battle.finished, false);
    assert.equal(answer.battle.result, null);
  });
});

test('an answer of the wrong shape is unexpected-answer, never shown', async () => {
  const open = { finished: xdr.ScVal.scvBool(false), result: u32(0), prize: u32(0), prize_card: u32(0) };
  const wrong = [
    ['shop_info', () => shopVal({ pack_price: u32(0) })],
    ['shop_info', () => shopVal({ pack_price: u32(101) })],
    ['shop_info', () => shopVal({ pack_price: u64(5) })],
    ['shop_info', () => shopVal({ shop_owner: u32(1) })],
    ['shop_info', () => shopVal({ extra: u32(1) })],
    ['shop_info', () => struct({ pack_price: u32(5) })],
    ['shop_info', () => vec([u32(5)])],
    ['player_info', () => playerVal({ battle_open: u32(1) })],
    ['player_info', () => playerVal({ battles: u32(0) })], // an open battle that was never started
    ['player_info', () => playerVal({ wins: u64(1) })],
    ['player_info', () => struct({ packs: u32(1), battles: u32(1), wins: u32(0), losses: u32(0), draws: u32(0), cards: u32(5), prizes_taken: u32(0), prizes_waiting: vec([]) })],
    ['cards_of', () => vec(Array.from({ length: 26 }, (_, id) => cardVal({ id, kind: 1 })))],
    ['cards_of', () => vec([cardVal({ id: 1, kind: 0 })])],
    ['last_pack', () => packVal(1, REAL_PACK.slice(0, 4))],
    ['last_pack', () => packVal(0, REAL_PACK)],
    ['last_battle', () => battleVal({ result: u32(3) })],
    ['last_battle', () => battleVal({ result: u32(0) })], // a loss, yet a prize is set
    ['last_battle', () => battleVal({ prize: u32(0) })], // a win with no prize card
    ['last_battle', () => battleVal({ rolls: xdr.ScVal.scvBytes(Buffer.alloc(32)) })],
    ['last_battle', () => battleVal({ moves: u64(BigInt(1) << BigInt(40)) })], // something past the 8th move
    ['last_battle', () => battleVal({ my_cards: vec([41, 42, 43].map(u32)) })],
    ['last_battle', () => battleVal({ my_cards: vec([41, 41, 43, 44].map(u32)) })],
    ['last_battle', () => battleVal(open)], // open, yet with moves kept
    ['battle_board', () => viewVal(BATTLES[0].views[2], { computer_light: u32(16) })],
    ['battle_board', () => viewVal(BATTLES[0].views[2], { allowed: u32(0) })], // a turn with nothing to do
    ['battle_board', () => viewVal(BATTLES[0].views[2], { steps: vec([u32(11)]) })],
    ['battle_board', () => viewVal(BATTLES[0].views.at(-1), { result: u32(1) })], // not what the end step says
    ['battle_board', () => viewVal(BATTLES[0].views[2], { my_hand: vec([0, 4, 0].map(u32)) })],
  ];
  const readers = {
    shop_info: () => duel.readShop(CONTRACT_ID, ENDPOINTS),
    player_info: () => duel.readPlayer(CONTRACT_ID, ME, ENDPOINTS),
    cards_of: () => duel.readCards(CONTRACT_ID, ME, 0, ENDPOINTS),
    last_pack: () => duel.readLastPack(CONTRACT_ID, ME, ENDPOINTS),
    last_battle: () => duel.readLastBattle(CONTRACT_ID, ME, ENDPOINTS),
    battle_board: () => duel.readBoard(CONTRACT_ID, ME, BATTLES[0].moves.slice(0, 2), ENDPOINTS),
  };
  for (const [name, answer] of wrong) {
    await withNetwork({ [name]: answer }, async () => {
      assert.deepEqual(await readers[name](), { ok: false, reason: 'unexpected-answer' }, name);
    });
  }
  // The control: the same readers accept the right shapes, so the refusals above are about the shapes.
  await withNetwork({
    last_battle: () => battleVal(), last_pack: () => none(), cards_of: () => vec([cardVal({ id: 1, kind: 24 })]), battle_board: () => viewVal(BATTLES[0].views[2]),
  }, async () => {
    assert.equal((await duel.readLastBattle(CONTRACT_ID, ME, ENDPOINTS)).battle.result, 'won');
    assert.deepEqual(await duel.readLastPack(CONTRACT_ID, ME, ENDPOINTS), { ok: true, pack: null });
    assert.deepEqual(await duel.readCards(CONTRACT_ID, ME, 0, ENDPOINTS), { ok: true, cards: [{ id: 1, kind: 24 }] });
    assert.equal((await duel.readBoard(CONTRACT_ID, ME, BATTLES[0].moves.slice(0, 2), ENDPOINTS)).board.movesTaken, 2);
  });
});

test('cards are read 25 at a time from the place asked; a wallet, cards or moves that are none are refused before the network', async () => {
  await withNetwork({ cards_of: (args) => {
    assert.equal(args[1].u32(), 25);
    assert.equal(args[2].u32(), 25);
    return vec([cardVal({ id: 26, kind: 3 })]);
  } }, async () => {
    assert.deepEqual(await duel.readCards(CONTRACT_ID, ME, 25, ENDPOINTS), { ok: true, cards: [{ id: 26, kind: 3 }] });
  });
  await withNetwork({}, async (net) => {
    assert.deepEqual(await duel.readPlayer(CONTRACT_ID, CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    assert.deepEqual(await duel.readCards(CONTRACT_ID, ME, -1, ENDPOINTS), { ok: false, reason: 'invalid-value' });
    assert.deepEqual(await duel.prepareStartBattle(CONTRACT_ID, ME, [1, 2, 3, 3], ENDPOINTS), { ok: false, reason: 'invalid-value' });
    assert.deepEqual(await duel.prepareStartBattle(CONTRACT_ID, ME, [1, 2, 3], ENDPOINTS), { ok: false, reason: 'invalid-value' });
    assert.deepEqual(await duel.readBoard(CONTRACT_ID, ME, [30], ENDPOINTS), { ok: false, reason: 'invalid-value' });
    assert.deepEqual(await duel.readBoard(CONTRACT_ID, ME, [1, 1, 1, 1, 1, 1, 1, 1, 1], ENDPOINTS), { ok: false, reason: 'invalid-value' });
    assert.deepEqual(await duel.prepareFinishBattle(CONTRACT_ID, ME, 1, [], ENDPOINTS), { ok: false, reason: 'invalid-value' });
    assert.equal(net.requests.length, 0);
  });
});

test('a refusal number reaches the game’s own words', async () => {
  await withNetwork({ card_kind: () => simulationError('Error(Contract, #904)') }, async () => {
    const answer = await duel.readCardKind(CONTRACT_ID, 77, ENDPOINTS);
    assert.deepEqual(answer, { ok: false, reason: 'call-refused', code: 904 });
    assert.equal(failureWords(answer, 'en'), t('duel.refused.unknownCard', 'en'));
    assert.equal(failureWords(answer, 'tr'), t('duel.refused.unknownCard', 'tr'));
  });
  for (const [code, key] of [[903, 'duel.refused.notEnoughTestMoney'], [10, 'duel.refused.notEnoughTestMoney']]) {
    await withNetwork({ buy_pack: () => simulationError(`Error(Contract, #${code})`) }, async () => {
      const prepared = await duel.prepareBuyPack(CONTRACT_ID, ME, ENDPOINTS);
      assert.deepEqual(prepared, { ok: false, reason: 'call-refused', code });
      assert.equal(failureWords(prepared, 'en'), t(key, 'en'), String(code));
    });
  }
});

test('a battle refusal, 909 to 914, from a move or from recording the result, shows its own words', async () => {
  const keys = {
    909: 'duel.refused.noBattleOpen', 910: 'duel.refused.wrongBattle', 911: 'duel.refused.illegalMove',
    912: 'duel.refused.battleNotOver', 913: 'duel.refused.movesAfterEnd', 914: 'duel.refused.movesNotWellFormed',
  };
  for (const [code, key] of Object.entries(keys).map(([code, key]) => [Number(code), key])) {
    const refuse = () => simulationError(`Error(Contract, #${code})`);
    await withNetwork({ battle_board: refuse, finish_battle: refuse, start_battle: refuse }, async () => {
      for (const answer of [
        await duel.readBoard(CONTRACT_ID, ME, [1, 2], ENDPOINTS),
        await duel.prepareFinishBattle(CONTRACT_ID, ME, 3, [1, 2], ENDPOINTS),
        await duel.prepareStartBattle(CONTRACT_ID, ME, [1, 2, 3, 4], ENDPOINTS),
      ]) {
        assert.deepEqual(answer, { ok: false, reason: 'call-refused', code });
        for (const locale of ['en', 'tr']) assert.equal(failureWords(answer, locale), t(key, locale), `${code} ${locale}`);
      }
    });
  }
});

test('a move asks `battle_board` with the wallet and every move so far as one u64, the very number the contract was given', async () => {
  for (const battle of [BATTLES[0], BATTLES[39]]) {
    for (let at = 0; at <= battle.moves.length; at += 1) {
      const sent = [];
      await withNetwork({ battle_board: (args) => {
        assert.equal(args.length, 2);
        assert.equal(Address.fromScVal(args[0]).toString(), ME);
        assert.equal(args[1].switch().name, 'scvU64');
        sent.push(args[1].u64().toString());
        return viewVal(battle.views[at]);
      } }, async (net, calls) => {
        const answer = await duel.readBoard(CONTRACT_ID, ME, battle.moves.slice(0, at), ENDPOINTS);
        assert.equal(answer.ok, true);
        assert.deepEqual(answer.board, boardFromAnswer(battle.views[at]));
        assert.deepEqual(calls, ['battle_board']);
        // A read: nobody is asked to sign, nothing is sent.
        assert.deepEqual(net.requests.map((request) => request.json.method), ['simulateTransaction']);
      });
      const expected = battle.moves.slice(0, at).reduce((sum, code, place) => sum + BigInt(code) * BigInt(32) ** BigInt(place), BigInt(0));
      assert.deepEqual(sent, [String(expected)]);
    }
    assert.equal(String(battle.moves.reduce((sum, code, place) => sum + BigInt(code) * BigInt(32) ** BigInt(place), BigInt(0))), battle.packed);
  }
});

/** A pack buy prepared against the stand-in and signed by the wallet, the way Varial would. */
async function signed(name, prepare) {
  const { net } = network({ [name]: () => vec(TRIAL_PACK.map(cardVal)) });
  try {
    const prepared = await prepare();
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    return { signedXdr: signAs(WALLET, prepared.xdr), hash: readBack(prepared.xdr).hash().toString('hex') };
  } finally {
    net.restore();
  }
}

function sent(net, hash, status = 'SUCCESS', extra = {}) {
  net.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
  net.rpc('getTransaction', () => transactionAnswer(status, hash, extra));
}

test('the pack shown is the one read after the buy went through, counted by its number, never the trial run’s', async () => {
  const { signedXdr, hash } = await signed('buy_pack', () => duel.prepareBuyPack(CONTRACT_ID, ME, ENDPOINTS));
  await withNetwork({ last_pack: () => packVal(3, REAL_PACK) }, async (net, calls) => {
    sent(net, hash);
    const done = await duel.sendBuyPack(CONTRACT_ID, ME, signedXdr, 2, ENDPOINTS);
    assert.deepEqual(done, { ok: true, hash, after: { ok: true, value: { number: 3, cards: REAL_PACK } } });
    assert.deepEqual(calls, ['last_pack']);
  });
  // The last pack read is still the one from before the press (or any other number): the buy went through, the pack is not shown.
  for (const number of [2, 4]) {
    await withNetwork({ last_pack: () => packVal(number, REAL_PACK) }, async (net) => {
      sent(net, hash);
      assert.deepEqual(await duel.sendBuyPack(CONTRACT_ID, ME, signedXdr, 2, ENDPOINTS), { ok: true, hash, after: { ok: false, reason: 'unexpected-answer' } });
    });
  }
  // The reading fails: still a buy that went through, with its hash.
  await withNetwork({ last_pack: () => simulationError('Error(Storage, MissingValue)') }, async (net) => {
    sent(net, hash);
    const done = await duel.sendBuyPack(CONTRACT_ID, ME, signedXdr, 2, ENDPOINTS);
    assert.equal(done.ok, true);
    assert.equal(done.hash, hash);
    assert.equal(done.after.ok, false);
  });
});

test('a buy refused on the network keeps its hash and its number; one that may still go through says so', async () => {
  const { signedXdr, hash } = await signed('buy_pack', () => duel.prepareBuyPack(CONTRACT_ID, ME, ENDPOINTS));
  await withNetwork({}, async (net) => {
    sent(net, hash, 'FAILED', { diagnosticEventsXdr: [diagnosticContractError(10).toXDR('base64')] });
    const answer = await duel.sendBuyPack(CONTRACT_ID, ME, signedXdr, 2, ENDPOINTS);
    assert.deepEqual(answer, { ok: false, reason: 'call-refused', code: 10, hash });
    assert.equal(failureWords(answer, 'en'), t('duel.refused.notEnoughTestMoney', 'en'));
  });
  await withNetwork({}, async (net) => {
    net.rpc('sendTransaction', () => sendAnswer('TRY_AGAIN_LATER', hash));
    assert.deepEqual(await duel.sendBuyPack(CONTRACT_ID, ME, signedXdr, 2, ENDPOINTS), { ok: false, reason: 'busy', hash: null });
  });
});

test('starting a battle sends the player and the 4 cards in order, then reads its board before the first move', async () => {
  const picked = [9, 3, 27, 1];
  await withNetwork({ start_battle: (args) => {
    assert.equal(args.length, 5);
    assert.equal(Address.fromScVal(args[0]).toString(), ME);
    assert.deepEqual(args.slice(1).map((arg) => arg.u32()), picked);
    return struct({ number: u32(1), player_first: xdr.ScVal.scvBool(true) });
  } }, async () => {
    assert.equal((await duel.prepareStartBattle(CONTRACT_ID, ME, picked, ENDPOINTS)).ok, true);
  });
  const first = { ...BATTLES[0].views[0], number: 4, my_cards: picked };
  const { signedXdr, hash } = await signed('start_battle', () => duel.prepareStartBattle(CONTRACT_ID, ME, picked, ENDPOINTS));
  await withNetwork({ battle_board: (args) => {
    assert.equal(args[1].u64().toString(), '0', 'the board before any move');
    return viewVal(first);
  } }, async (net, calls) => {
    sent(net, hash);
    const done = await duel.sendStartBattle(CONTRACT_ID, ME, signedXdr, 3, picked, ENDPOINTS);
    assert.equal(done.ok, true);
    assert.equal(done.hash, hash);
    assert.deepEqual(done.after, { ok: true, value: boardFromAnswer(first) });
    assert.deepEqual(calls, ['battle_board']);
  });
  // Another battle number, or other cards: the start went through, its board is not shown.
  for (const view of [{ ...first, number: 3 }, { ...first, my_cards: [1, 27, 3, 9] }, { ...first, number: 5 }]) {
    await withNetwork({ battle_board: () => viewVal(view) }, async (net) => {
      sent(net, hash);
      assert.deepEqual((await duel.sendStartBattle(CONTRACT_ID, ME, signedXdr, 3, picked, ENDPOINTS)).after, { ok: false, reason: 'unexpected-answer' });
    });
  }
});

test('recording the result sends the wallet, the battle’s number, its moves as one u64 and a pick, then shows what was read after', async () => {
  const battle = BATTLES[9];
  await withNetwork({ finish_battle: (args) => {
    assert.equal(args.length, 4);
    assert.equal(Address.fromScVal(args[0]).toString(), ME);
    assert.equal(args[1].u32(), 4);
    assert.equal(args[2].switch().name, 'scvU64');
    assert.equal(args[2].u64().toString(), battle.packed);
    assert.equal(args[3].switch().name, 'scvU32');
    // The trial run's answer: another prize kind than the real run will draw.
    return struct({ number: u32(4), result: u32(1), prize: u32(1), card: u32(777) });
  } }, async () => {
    assert.equal((await duel.prepareFinishBattle(CONTRACT_ID, ME, 4, battle.moves, ENDPOINTS)).ok, true);
  });
  const { signedXdr, hash } = await signed('finish_battle', () => duel.prepareFinishBattle(CONTRACT_ID, ME, 4, battle.moves, ENDPOINTS));
  await withNetwork({ last_battle: () => battleVal({ prize: u32(23) }) }, async (net, calls) => {
    sent(net, hash);
    const done = await duel.sendFinishBattle(CONTRACT_ID, ME, signedXdr, 4, battle.moves, ENDPOINTS);
    assert.equal(done.ok, true);
    assert.equal(done.after.ok, true);
    assert.equal(done.after.value.prize, 23, 'the prize card read after it went through, never the trial run’s');
    assert.equal(done.after.value.prizeCard, 777);
    assert.deepEqual(calls, ['last_battle']);
  });
  // Not recorded yet, another battle, or other moves: it went through, and nothing is shown as its result.
  const open = { finished: xdr.ScVal.scvBool(false), result: u32(0), prize: u32(0), prize_card: u32(0) };
  for (const answer of [battleVal(open, []), battleVal({ number: u32(5) }), battleVal({}, battle.moves.slice(0, -1))]) {
    await withNetwork({ last_battle: () => answer }, async (net) => {
      sent(net, hash);
      assert.deepEqual((await duel.sendFinishBattle(CONTRACT_ID, ME, signedXdr, 4, battle.moves, ENDPOINTS)).after, { ok: false, reason: 'unexpected-answer' });
    });
  }
});

test('a change asks the wallet before anything is sent: with no wallet here, nothing is sent', async () => {
  await withNetwork({ buy_pack: () => vec(TRIAL_PACK.map(cardVal)) }, async (net) => {
    const stages = [];
    const answer = await duel.buyPack(CONTRACT_ID, ME, 0, (stage) => stages.push(stage), ENDPOINTS);
    assert.deepEqual(answer, { ok: false, reason: 'wallet-missing', hash: null });
    assert.deepEqual(stages, ['preparing', 'approving']);
    assert.deepEqual(net.requests.map((request) => request.json.method), ['getLedgerEntries', 'simulateTransaction']);
  });
});

test('a pack and a recorded result each send the wallet and a new random number, a fresh one each time (review F9)', async () => {
  for (const [name, prepare, place] of [
    ['buy_pack', () => duel.prepareBuyPack(CONTRACT_ID, ME, ENDPOINTS), 1],
    ['finish_battle', () => duel.prepareFinishBattle(CONTRACT_ID, ME, 4, BATTLES[9].moves, ENDPOINTS), 3],
  ]) {
    const picks = [];
    await withNetwork({ [name]: (args) => {
      assert.equal(args.length, place + 1, name);
      assert.equal(args[0].switch().name, 'scvAddress', name);
      assert.equal(args[place].switch().name, 'scvU32', name);
      picks.push(args[place].u32());
      return vec(TRIAL_PACK.map(cardVal));
    } }, async () => {
      for (let at = 0; at < 4; at += 1) assert.equal((await prepare()).ok, true, name);
    });
    assert.equal(picks.length, 4, name);
    assert.ok(picks.every((pick) => Number.isInteger(pick) && pick >= 0 && pick <= 4_294_967_295), name);
    assert.equal(new Set(picks).size, 4, `${name}: the same number twice: ${picks}`);
  }
});

test('the random number a pack or a recorded result sends uses all 32 bits (review F12)', async () => {
  // With every random byte at its largest, the number is the largest a call can carry. A number drawn from
  // one or two bytes would be 255 or 65,535, and a few hundred values would let someone block a wallet again.
  const crypto = globalThis.crypto;
  const own = Object.getOwnPropertyDescriptor(crypto, 'getRandomValues');
  crypto.getRandomValues = (array) => {
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(0xff);
    return array;
  };
  try {
    for (const [name, prepare, place] of [
      ['buy_pack', () => duel.prepareBuyPack(CONTRACT_ID, ME, ENDPOINTS), 1],
      ['finish_battle', () => duel.prepareFinishBattle(CONTRACT_ID, ME, 4, BATTLES[9].moves, ENDPOINTS), 3],
    ]) {
      const picks = [];
      await withNetwork({ [name]: (args) => {
        picks.push(args[place].u32());
        return vec(TRIAL_PACK.map(cardVal));
      } }, async () => {
        assert.equal((await prepare()).ok, true, name);
      });
      assert.deepEqual(picks, [4_294_967_295], name);
    }
  } finally {
    if (own === undefined) delete crypto.getRandomValues;
    else Object.defineProperty(crypto, 'getRandomValues', own);
  }
});
