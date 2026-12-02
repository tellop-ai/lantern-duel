/**
 * What Lantern Duel's screens decide and say (`app/duel-view.ts`), at every edge
 * they have: cards 25 at a time (24, 25 and 26 cards), picking 4 cards, the
 * pack price against a wallet's test XLM, every refusal number, the light a
 * play takes against what the contract then took, the moves kept in this
 * browser, and a plain sentence for every step of 40 real battles.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  DUEL_REFUSAL_KEYS,
  MOVES_REFUSED,
  canAffordPack,
  cardName,
  choosable,
  costWords,
  failureWords,
  laneTargets,
  lightToPay,
  moveWords,
  nextCardsStart,
  stepWords,
  togglePick,
} from '../app/duel-view.ts';
import { problemWords } from '../app/stellar-problems.ts';
import { MESSAGES, t } from '../lib/i18n/index.js';
import { decodeMove, forgetMoves, readSavedMoves, saveMoves, savedMovesKey } from '../lib/lantern-duel/moves.ts';
import { applyStep, decodeStep, replay, startingBoard } from '../lib/lantern-duel/steps.ts';
import * as duel from '../lib/stellar/lantern-duel.ts';
import { CONTRACT_ID, ENDPOINTS, WALLET, installFakeNetwork, invocationOf, readBack, simulationSuccess } from './fixtures/stellar/fake-network.mjs';
import { xdr } from '@stellar/stellar-sdk';

const BATTLES = JSON.parse(readFileSync(new URL('./fixtures/lantern-duel/battles.json', import.meta.url), 'utf8'));
const LOCALES = ['en', 'tr'];

/** Reads a player's whole collection the way My cards does: 25 at a time, "More" while `nextCardsStart` says so. */
async function readAll(total) {
  const net = installFakeNetwork();
  let reads = 0;
  net.rpc('simulateTransaction', (params) => {
    const { name, args } = invocationOf(readBack(params.transaction));
    assert.equal(name, 'cards_of');
    reads += 1;
    const start = args[1].u32();
    const count = Math.min(args[2].u32(), 25);
    const cards = [];
    for (let at = start; at < Math.min(start + count, total); at += 1) {
      cards.push(xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('id'), val: xdr.ScVal.scvU32(at + 1) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('kind'), val: xdr.ScVal.scvU32((at % 24) + 1) }),
      ]));
    }
    return simulationSuccess(xdr.ScVal.scvVec(cards));
  });
  try {
    const shown = [];
    let start = 0;
    while (start !== null) {
      const answer = await duel.readCards(CONTRACT_ID, WALLET.publicKey(), start, ENDPOINTS);
      assert.equal(answer.ok, true);
      shown.push(...answer.cards);
      start = nextCardsStart(shown.length, total);
    }
    assert.deepEqual(net.unexpected, []);
    return { shown: shown.length, reads, ids: new Set(shown.map((card) => card.id)).size };
  } finally {
    net.restore();
  }
}

test('cards come 25 at a time: 24 and 25 need one reading, 26 a second for the last card', async () => {
  assert.deepEqual(await readAll(24), { shown: 24, reads: 1, ids: 24 });
  assert.deepEqual(await readAll(25), { shown: 25, reads: 1, ids: 25 });
  assert.deepEqual(await readAll(26), { shown: 26, reads: 2, ids: 26 });
  assert.equal(nextCardsStart(0, 0), null);
  assert.equal(nextCardsStart(25, 26), 25);
  assert.equal(nextCardsStart(25, 25), null);
  assert.equal(nextCardsStart(24, 25), 24);
});

test('picking: up to 4 different cards in the order pressed, and a second press takes one out', () => {
  let picked = [];
  for (const id of [7, 3, 9, 1, 5]) picked = togglePick(picked, id);
  assert.deepEqual(picked, [7, 3, 9, 1], 'a fifth card is not added');
  picked = togglePick(picked, 3);
  assert.deepEqual(picked, [7, 9, 1]);
  assert.deepEqual(togglePick(picked, 5), [7, 9, 1, 5]);
});

test('the pack is offered from exactly its price: one unit of test XLM less is not enough', () => {
  assert.equal(canAffordPack('4.9999999', 5), false);
  assert.equal(canAffordPack('5', 5), true);
  assert.equal(canAffordPack('5.0000001', 5), true);
  assert.equal(canAffordPack('0', 1), false);
  assert.equal(canAffordPack('not money', 1), false);
});

test('each refusal number of the game has its own words; the test money’s own numbers read as not enough test XLM', () => {
  const codes = Object.keys(DUEL_REFUSAL_KEYS).map(Number);
  assert.deepEqual(codes, [900, 901, 902, 903, 904, 905, 906, 909, 910, 911, 912, 913, 914]);
  assert.deepEqual(MOVES_REFUSED, [911, 913, 914]);
  for (const locale of LOCALES) {
    const seen = new Set();
    for (const code of codes) {
      const words = failureWords({ reason: 'call-refused', code }, locale);
      assert.equal(words, MESSAGES[locale][DUEL_REFUSAL_KEYS[code]], `${locale} ${code}`);
      assert.ok(!words.startsWith('duel.'), words);
      seen.add(words);
    }
    assert.equal(seen.size, codes.length, `${locale}: two refusals share words`);
    for (const code of [1, 10, 15]) assert.equal(failureWords({ reason: 'call-refused', code }, locale), t('duel.refused.notEnoughTestMoney', locale));
    // The prize refusals are gone with the prizes waiting; a number the game does not have reads as the kit's words.
    for (const code of [0, 16, 899, 907, 908, 915]) assert.equal(failureWords({ reason: 'call-refused', code }, locale), problemWords('call-refused', locale));
    assert.equal(failureWords({ reason: 'declined' }, locale), problemWords('declined', locale));
    // Review F1: a change that reached the network and failed there with no number of the game's own says that
    // something changed meanwhile and to try again; one that never reached it keeps the kit's words.
    for (const reason of ['call-refused', 'rejected']) {
      assert.equal(failureWords({ reason, hash: 'ab12', code: undefined }, locale), t('duel.refused.changedMeanwhile', locale), reason);
      assert.equal(failureWords({ reason, hash: null }, locale), problemWords(reason, locale), reason);
    }
    assert.equal(failureWords({ reason: 'call-refused', code: 905, hash: 'ab12' }, locale), t('duel.refused.notYourCard', locale));
    assert.equal(failureWords({ reason: 'still-pending', hash: 'ab12' }, locale), problemWords('still-pending', locale));
  }
});

test('the light a play would take, as the turn shows it, is the light the contract then took, for every play of 40 battles', () => {
  let plays = 0;
  let paid = 0;
  for (const [b, battle] of BATTLES.entries()) {
    battle.moves.forEach((code, at) => {
      const move = decodeMove(code);
      if (move.type !== 'play') return;
      const before = battle.views[at];
      const after = battle.views[at + 1];
      const kind = before.my_hand[move.hand];
      const turn = after.steps.slice(before.steps.length);
      const end = turn.findIndex((value, place) => place > 0 && decodeStep(value).type === 'turn');
      const mine = turn.slice(0, end < 0 ? turn.length : end).map(decodeStep);
      const pay = mine.find((step) => step.type === 'pay' && step.side === 'player');
      assert.equal(lightToPay(kind, before.glow), pay === undefined ? 0 : pay.paid, `battle ${b} move ${at}`);
      plays += 1;
      if (pay !== undefined) paid += 1;
    });
  }
  assert.ok(plays > 100 && paid > 10, `plays ${plays}, paid ${paid}: too few to measure`);
  // On each side of the glow: a cost of 4 with glow 3, 4 and 5.
  assert.deepEqual([3, 4, 5].map((glow) => lightToPay(15, glow)), [1, 0, 0]);
  assert.equal(costWords(15, 3, 'en'), t('duel.turn.costLight', 'en', { cost: '4', light: '1' }));
  assert.equal(costWords(15, 4, 'tr'), t('duel.turn.costGlow', 'tr', { cost: '4' }));
});

test('a chosen move reads as one sentence naming the card and the lanes', () => {
  const lanes = [null, { kind: 10 }, null, null];
  assert.equal(moveWords(decodeMove(1), [0, 0, 0, 0], lanes, 'en'), 'Your move: rest.');
  assert.equal(moveWords(decodeMove(2 + 4 * 2 + 3), [1, 2, 3, 4], lanes, 'en'), 'Your move: play Dewdle into lane 4.');
  assert.equal(moveWords(decodeMove(18 + 3 * 1 + 2), [1, 2, 3, 4], lanes, 'en'), 'Your move: move Chirrow from lane 2 to lane 4.');
});

test('a clash reads as one plain sentence each for the strike, the strike back and the fall; a swap names both cards', () => {
  const play = (side, lane, kind, attack, health) => decodeStep(2 | (side << 4) | (lane << 5) | ((kind & 15) << 8) | ((kind >> 4) << 12) | (attack << 16) | (health << 20));
  let board = startingBoard();
  board = applyStep(board, play(0, 0, 10, 4, 3)); // the player's Chirrow
  board = applyStep(board, play(1, 0, 6, 3, 2)); // the computer's Dribbet
  const clash = decodeStep(4 | (4 << 8) | (3 << 12) | (0 << 16) | (0 << 20));
  assert.equal(
    stepWords(clash, board, 'en'),
    'Your Chirrow strikes the Dribbet: 4 damage. The Dribbet strikes back at your Chirrow: 3 damage. The Dribbet falls. Your Chirrow falls.',
  );
  // A swift attacker that fells its blocker first takes no strike back.
  const swift = decodeStep(4 | (4 << 8) | (0 << 12) | (0 << 16) | (3 << 20) + 4 * 2 ** 28);
  assert.equal(stepWords(swift, board, 'en'), 'Chirrow is swift and strikes first. Your Chirrow strikes the Dribbet: 4 damage. The Dribbet falls.');
  board = applyStep(board, play(0, 2, 1, 1, 2)); // the player's Pebbud in lane 3
  const swap = decodeStep(8 | (0 << 5) | (2 << 8) + 2 ** 28);
  assert.equal(stepWords(swap, board, 'en'), 'You move your Chirrow from lane 1 to lane 3, and your Pebbud takes its place.');
  const end = decodeStep(7 | (0 << 8) | (0 << 12) | (9 << 16) | (0 << 20));
  assert.equal(stepWords(end, board, 'en'), 'Your lantern goes out. You lose, with 0 light to the computer’s 9.');
});

test('every step of 40 real battles has words in both languages, with every value filled in and no bare key', () => {
  let sentences = 0;
  for (const battle of BATTLES) {
    const steps = duel.boardFromAnswer(battle.views.at(-1)).steps;
    const boards = replay(steps);
    steps.forEach((step, at) => {
      for (const locale of LOCALES) {
        const words = stepWords(step, boards[at], locale);
        assert.ok(words.length > 0 && !/[{}]/.test(words) && !/duel\./.test(words), `${locale}: ${words}`);
        assert.ok(!words.includes(t('duel.card.unknown', locale)), `${locale}: a card was not named: ${words}`);
        sentences += 1;
      }
    });
  }
  assert.ok(sentences > 2000);
  assert.equal(cardName(0, 'en'), t('duel.card.unknown', 'en'));
});

test('the moves are kept in this browser by game, wallet and battle, and a browser that refuses keeps nothing', () => {
  const kept = new Map();
  const store = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: (key) => kept.delete(key) };
  const key = savedMovesKey(CONTRACT_ID, WALLET.publicKey(), 3);
  assert.notEqual(key, savedMovesKey(CONTRACT_ID, WALLET.publicKey(), 4));
  assert.deepEqual(readSavedMoves(store, key), []);
  saveMoves(store, key, [5, 12, 1]);
  assert.deepEqual(readSavedMoves(store, key), [5, 12, 1]);
  assert.deepEqual(readSavedMoves(store, savedMovesKey(CONTRACT_ID, WALLET.publicKey(), 4)), []);
  forgetMoves(store, key);
  assert.deepEqual(readSavedMoves(store, key), []);
  // What is kept and is no list of moves reads as none: a code past 29, a 9th move, words.
  for (const odd of ['30', '1,1,1,1,1,1,1,1,1', 'five', '1,,2']) {
    kept.set(key, odd);
    assert.deepEqual(readSavedMoves(store, key), [], odd);
  }
  const refusing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('blocked'); } };
  assert.deepEqual(readSavedMoves(refusing, key), []);
  saveMoves(refusing, key, [1]);
  forgetMoves(refusing, key);
  assert.deepEqual(readSavedMoves(null, key), []);
});

test('the game’s words are in English and Turkish, translated, with the same values in each', () => {
  const keys = Object.keys(MESSAGES.en).filter((key) => key.startsWith('duel.'));
  assert.ok(keys.length > 150, `only ${keys.length} words were found, so nothing was measured`);
  const inside = /\b(?:transactions?|xdr|soroban|stroops?|lumens?|wasm|keypairs?|horizon|friendbot|nft|smart contracts?|simulat\w*|signatures?|u64|bits?|rows?|contract calls?)\b/i;
  const placeholders = (words) => [...words.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const key of keys) {
    for (const locale of LOCALES) {
      const words = MESSAGES[locale][key];
      assert.ok(typeof words === 'string' && words.trim().length > 0, `${locale} ${key}`);
      assert.ok(!inside.test(words), `${locale} ${key}: ${words}`);
      assert.ok(!/[$€£₺]|\b(?:dollars?|euros?|lira)\b/i.test(words), `${locale} ${key} names a real currency`);
    }
    assert.deepEqual(placeholders(MESSAGES.tr[key]), placeholders(MESSAGES.en[key]), key);
  }
  // Card names are the creatures' own names, the same in every language; every other word is translated.
  const names = keys.filter((key) => key.startsWith('duel.cardName.'));
  assert.equal(names.length, 24);
  for (const key of names) assert.equal(MESSAGES.tr[key], MESSAGES.en[key], key);
  const same = keys.filter((key) => !key.startsWith('duel.cardName.') && MESSAGES.tr[key] === MESSAGES.en[key]);
  assert.deepEqual(same, []);
  // Nothing about prize cards waiting to be taken is left.
  assert.deepEqual(keys.filter((key) => /^duel\.prizes\.|takePrizes|noPrizesWaiting|prizesTaken/.test(key)), []);
});

test('on every turn of 40 battles, the lanes lit for a chosen card are exactly those the contract’s `allowed` lets it go to', () => {
  const bits = (allowed) => Array.from({ length: 30 }, (_, code) => code).filter((code) => Math.floor(allowed / 2 ** code) % 2 === 1);
  let lit = 0;
  for (const battle of BATTLES) {
    for (const answer of battle.views) {
      if (answer.over) continue;
      const view = duel.boardFromAnswer(answer);
      const codes = bits(answer.allowed);
      const offered = choosable(view.moves);
      for (let place = 0; place < 4; place += 1) {
        const plays = codes.filter((code) => code >= 2 && code < 18 && Math.floor((code - 2) / 4) === place);
        assert.equal(offered.hand.has(place), plays.length > 0);
        const targets = laneTargets(view.moves, { kind: 'hand', place }, view.myLanes);
        assert.deepEqual([...targets.values()].map((target) => target.code).sort((a, b) => a - b), plays);
        for (const [lane, target] of targets) assert.equal(target.code, 2 + 4 * place + lane);
        lit += targets.size;
      }
      for (let from = 0; from < 4; from += 1) {
        const shifts = codes.filter((code) => code >= 18 && Math.floor((code - 18) / 3) === from);
        assert.equal(offered.board.has(from), shifts.length > 0);
        const targets = laneTargets(view.moves, { kind: 'board', lane: from }, view.myLanes);
        assert.deepEqual([...targets.values()].map((target) => target.code).sort((a, b) => a - b), shifts);
        for (const [to, target] of targets) assert.equal(target.kind, answer.my_lanes[to] === 0 ? 'move' : 'swap');
        lit += targets.size;
      }
      assert.equal(laneTargets(view.moves, null, view.myLanes).size, 0);
    }
  }
  assert.ok(lit > 1000);
});
