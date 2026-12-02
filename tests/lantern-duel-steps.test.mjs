/**
 * The page against the contract's own answers: 40 battles the release
 * contract played (`tests/fixtures/lantern-duel/battles.json`: the cards, the
 * player's moves, and every `battle_board` answer along the way, field names
 * as the contract gives them) and the example the page shows
 * (`lib/lantern-duel/example-battle.json`).
 *
 * Held, for every one of the 249 answers:
 *  - the page's parser reads it;
 *  - replaying its steps alone ends on exactly the answer's lanes (kind,
 *    attack, health and the "strikes next turn" mark, compared as the
 *    contract's own lane numbers) and both lights;
 *  - the page's list of legal moves is exactly the codes `allowed` sets, and
 *    each move it lists is the move that code stands for;
 *  - each answer's steps go on from the one before.
 * Also held: the moves pack into the very number the contract was given, a
 * step value is read field by field, and values that are no step, no list of
 * moves or no battle are refused rather than half shown.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { DUEL_RULES } from '../lib/lantern-duel/cards.ts';
import { allowedMoves, decodeMove, packMoves, unpackMoves } from '../lib/lantern-duel/moves.ts';
import { applyStep, battleSteps, decodeStep, playsOf, replay, settledBoard, startingBoard } from '../lib/lantern-duel/steps.ts';
import { boardFromAnswer, exampleFromFile, follows } from '../lib/stellar/lantern-duel.ts';

const BATTLES = JSON.parse(readFileSync(new URL('./fixtures/lantern-duel/battles.json', import.meta.url), 'utf8'));
const EXAMPLE = JSON.parse(readFileSync(new URL('../lib/lantern-duel/example-battle.json', import.meta.url), 'utf8'));
const EVERY_VIEW = [...BATTLES, EXAMPLE].flatMap((battle, b) => battle.views.map((view, v) => ({ view, label: `battle ${b} view ${v}` })));

/** A replayed card as the contract writes a lane: kind + 32 × attack + 1024 × health, + 32768 when it strikes next. */
const laneNumber = (card) => (card === null ? 0 : card.kind + 32 * card.attack + 1024 * card.health + (card.strikes ? 32768 : 0));

/** The codes whose bit `allowed` sets, worked out here without the page's code. */
const bitsOf = (allowed) => Array.from({ length: 32 }, (_, code) => code).filter((code) => (BigInt(allowed) >> BigInt(code)) & BigInt(1));

/** The engine's own formulas for a move's code (`play_code`, `shift_code`). */
function engineCode(move) {
  if (move.type === 'rest') return 1;
  if (move.type === 'play') return 2 + 4 * move.hand + move.lane;
  return 18 + 3 * move.from + (move.to > move.from ? move.to - 1 : move.to);
}

test('the fixtures are the release contract’s 40 battles, with every kind of step, a swap and all three results among them', () => {
  assert.equal(BATTLES.length, 40);
  assert.equal(EVERY_VIEW.length, 249 + EXAMPLE.views.length);
  const types = new Set(EVERY_VIEW.flatMap(({ view }) => battleSteps(view.steps).map((step) => step.type)));
  assert.deepEqual([...types].sort(), ['boost', 'clash', 'end', 'lantern', 'mend', 'pay', 'play', 'rest', 'shift', 'turn']);
  const swaps = EVERY_VIEW.flatMap(({ view }) => battleSteps(view.steps).filter((step) => step.type === 'shift' && step.swapped));
  assert.ok(swaps.length > 0, 'no swap among the fixtures, so the swap is not measured');
  assert.deepEqual([...new Set(BATTLES.map((battle) => battle.result))].sort(), [0, 1, 2]);
  assert.deepEqual([...new Set(BATTLES.map((battle) => battle.views.at(-1).why))].sort(), [0, 1, 2]);
});

test('the page’s parser reads every answer the contract gave', () => {
  for (const { view, label } of EVERY_VIEW) {
    const read = boardFromAnswer(view);
    assert.ok(read !== null, `${label}: not read`);
    assert.equal(read.playerLight, view.player_light, label);
    assert.equal(read.computerLight, view.computer_light, label);
    assert.equal(read.over, view.over, label);
    assert.deepEqual(read.myLanes.map(laneNumber), view.my_lanes, label);
    assert.deepEqual(read.theirLanes.map(laneNumber), view.their_lanes, label);
    assert.deepEqual(read.myHand, view.my_hand, label);
    assert.equal(read.steps.length, view.steps.length, label);
  }
});

test('replaying an answer’s steps ends on exactly its lanes and lights', () => {
  let strikesSeen = 0;
  for (const { view, label } of EVERY_VIEW) {
    const steps = battleSteps(view.steps);
    const boards = replay(steps);
    assert.ok(boards !== null, `${label}: a step did not fit the board`);
    const end = settledBoard(boards.at(-1));
    assert.deepEqual(end.player.lanes.map(laneNumber), view.my_lanes, `${label}: your lanes`);
    assert.deepEqual(end.computer.lanes.map(laneNumber), view.their_lanes, `${label}: the computer’s lanes`);
    assert.equal(end.player.light, view.player_light, `${label}: your light`);
    assert.equal(end.computer.light, view.computer_light, `${label}: the computer’s light`);
    strikesSeen += [...view.my_lanes, ...view.their_lanes].filter((lane) => lane >= 32768).length;
  }
  assert.ok(strikesSeen > 100, 'almost no card was marked to strike, so the mark is not measured');
});

test('the page’s legal moves for an answer are exactly the codes its `allowed` sets, each read as the move it stands for', () => {
  let offered = 0;
  for (const { view, label } of EVERY_VIEW) {
    const read = boardFromAnswer(view);
    assert.deepEqual(read.moves.map((move) => move.code), bitsOf(view.allowed), label);
    for (const move of read.moves) assert.equal(engineCode(move), move.code, `${label}: code ${move.code}`);
    offered += read.moves.length;
    if (!view.over) assert.ok(read.moves.length > 0, `${label}: a turn with nothing to do`);
  }
  assert.ok(offered > 1000);
  // Every code from 1 to 29 is a move; 0, 30 and 31 are none.
  for (let code = 1; code <= 29; code += 1) assert.equal(engineCode(decodeMove(code)), code);
  for (const odd of [0, 30, 31, -1, 1.5, '1']) assert.equal(decodeMove(odd), null, String(odd));
  assert.equal(allowedMoves(2 ** 30), null, 'a bit for no move');
});

test('each answer goes on from the one before, one move further, by a move the one before allowed', () => {
  for (const [b, battle] of BATTLES.entries()) {
    const views = battle.views.map(boardFromAnswer);
    for (let at = 1; at < views.length; at += 1) {
      assert.ok(follows(views[at - 1], views[at]), `battle ${b} view ${at}`);
      assert.equal(views[at].movesTaken, at);
      assert.ok(views[at - 1].moves.some((move) => move.code === battle.moves[at - 1]), `battle ${b} move ${at}`);
    }
    assert.ok(views.at(-1).over, `battle ${b} ends over`);
    // Each side plays its own cards, in its own hand's order of places it chose.
    const plays = playsOf(views.at(-1).steps, 'player');
    for (const kind of plays) assert.ok(battle.my_kinds.includes(kind), `battle ${b}`);
    assert.ok(exampleFromFile(battle) !== null, `battle ${b} as an example`);
  }
  // A later answer that is not the same battle does not follow.
  const [first, second] = BATTLES[0].views.map(boardFromAnswer);
  assert.equal(follows(first, { ...second, number: second.number + 1 }), false);
  assert.equal(follows(second, first), false, 'fewer steps');
});

test('the page’s example battle is the fixture’s, read as a battle', () => {
  assert.deepEqual(EXAMPLE, JSON.parse(readFileSync(new URL('./fixtures/lantern-duel/example-battle.json', import.meta.url), 'utf8')));
  const example = exampleFromFile(EXAMPLE);
  assert.ok(example !== null);
  assert.equal(example.views.length, example.moves.length + 1);
  assert.equal(example.views.at(-1).result, 'won');
  // Not a battle: a move the view before did not allow, or one view short.
  assert.equal(exampleFromFile({ ...EXAMPLE, moves: [18, ...EXAMPLE.moves.slice(1)] }), null);
  assert.equal(exampleFromFile({ ...EXAMPLE, views: EXAMPLE.views.slice(0, -1) }), null);
});

test('the moves pack into the very number the contract was given, and back', () => {
  for (const [b, battle] of BATTLES.entries()) {
    assert.equal(String(packMoves(battle.moves)), battle.packed, `battle ${b}`);
    assert.deepEqual(unpackMoves(BigInt(battle.packed)), battle.moves, `battle ${b}`);
  }
  assert.ok(BATTLES.some((battle) => BigInt(battle.packed) > BigInt(2 ** 32)), 'no list past 32 bits, so the large ones are not measured');
  assert.equal(packMoves([]), BigInt(0));
  assert.deepEqual(unpackMoves(BigInt(0)), []);
  // At most 8 moves, each a move.
  const eight = [29, 1, 17, 18, 2, 28, 1, 29];
  assert.equal(packMoves(eight), eight.reduce((sum, code, at) => sum + BigInt(code) * BigInt(32) ** BigInt(at), BigInt(0)));
  assert.deepEqual(unpackMoves(packMoves(eight)), eight);
  assert.equal(packMoves([1, 1, 1, 1, 1, 1, 1, 1, 1]), null, 'a 9th move');
  assert.equal(packMoves([30]), null);
  assert.equal(packMoves([0]), null);
  assert.equal(unpackMoves(BigInt(1) << BigInt(40)), null, 'something past the 8th move');
  assert.equal(unpackMoves(BigInt(1) << BigInt(5)), null, 'a move after an empty place');
  assert.equal(unpackMoves(BigInt(30)), null, 'no move');
  assert.equal(unpackMoves(5), null, 'not a whole number of the kind the network gives');
});

test('a step value is read field by field, the new steps and the end’s reason included', () => {
  assert.deepEqual(decodeStep(1 | (1 << 4) | (2 << 8) | (4 << 12)), { type: 'turn', side: 'computer', turn: 2, glow: 4 });
  assert.deepEqual(decodeStep(10 | (2 << 8) | (11 << 12)), { type: 'pay', side: 'player', paid: 2, light: 11 });
  // Kind 18 (f1 2, f2 1), the computer, lane 2, attack 4, health 7, 1 light paid.
  const play = 2 | (1 << 4) | (2 << 5) | (2 << 8) | (1 << 12) | (4 << 16) | (7 << 20) | (1 << 24);
  assert.deepEqual(decodeStep(play), { type: 'play', side: 'computer', lane: 2, kind: 18, attack: 4, health: 7, paid: 1 });
  assert.deepEqual(decodeStep(8 | (3 << 5) | (1 << 8) + 2 ** 28), { type: 'shift', side: 'player', from: 3, to: 1, swapped: true });
  assert.deepEqual(decodeStep(8 | (1 << 5) | (2 << 8)), { type: 'shift', side: 'player', from: 1, to: 2, swapped: false });
  assert.deepEqual(decodeStep(9 | (1 << 4)), { type: 'rest', side: 'computer' });
  assert.deepEqual(decodeStep(7 | (1 << 8) | (6 << 12) | (1 << 20)), { type: 'end', result: 'won', why: 'no-cards', playerLight: 6, computerLight: 0 });
  // A clash with every flag set: a value above 2^31, read whole.
  const clash = (4 | (3 << 5) | (5 << 8) | (2 << 12) | (0 << 16) | (1 << 20)) + 0xf * 2 ** 28;
  assert.deepEqual(decodeStep(clash), {
    type: 'clash', attacker: 'player', lane: 3, toBlocker: 5, toAttacker: 2, blockerHealth: 0, attackerHealth: 1,
    attackerSpark: true, blockerSpark: true, attackerFirst: true, blockerFirst: true,
  });
  // No step, and values that are no step: an old round step, turn 0, glow 2, a shift onto its own lane, a pay of 0, an end for a 4th reason.
  for (const odd of [0, 11, 15, 1 | (1 << 8) | (2 << 12), 1 | (3 << 12), 8 | (2 << 5) | (2 << 8), 10, 7 | (3 << 20), -1, 2 ** 32, 1.5, '257', null]) {
    assert.equal(decodeStep(odd), null, String(odd));
  }
});

test('steps that are not a battle’s are refused, not half shown', () => {
  const good = BATTLES[0].views.at(-1).steps;
  assert.ok(battleSteps(good) !== null);
  assert.equal(battleSteps([...good, good[0]]), null, 'a step after the end');
  assert.equal(battleSteps([good[0], 0, good[1]]), null, 'a value that is no step');
  assert.equal(battleSteps(Array.from({ length: DUEL_RULES.mostSteps + 1 }, () => good[0])), null, 'longer than a battle');
  assert.equal(battleSteps('steps'), null);
  assert.deepEqual(battleSteps([]), [], 'a battle waiting for the player’s first move has no step yet');
  // A step about a lane where no card stands does not fit the board, nor a play into a lane already taken,
  // nor a swap with nobody there, nor a plain move onto a card.
  assert.equal(applyStep(startingBoard(), decodeStep(6 | (2 << 8))), null);
  const play = decodeStep(2 | (1 << 8) | (1 << 16) | (2 << 20));
  assert.equal(replay([play, play]), null);
  assert.equal(replay([play, decodeStep(8 | (1 << 8) + 2 ** 28)]), null);
  const second = decodeStep(2 | (1 << 5) | (1 << 8) | (1 << 16) | (2 << 20));
  assert.equal(replay([play, second, decodeStep(8 | (1 << 8))]), null);
  // The parser refuses an answer whose steps do not fit, whose light is past 15, or that is over with moves left.
  const view = BATTLES[0].views[2];
  assert.equal(boardFromAnswer({ ...view, steps: [play, play].map(() => 2 | (1 << 8) | (1 << 16) | (2 << 20)) }), null);
  assert.equal(boardFromAnswer({ ...view, player_light: 16 }), null);
  assert.equal(boardFromAnswer({ ...BATTLES[0].views.at(-1), allowed: 2 }), null);
  assert.equal(boardFromAnswer({ ...view, allowed: 0 }), null, 'a turn with nothing to do');
  assert.equal(boardFromAnswer({ ...view, my_lanes: [0, 0, 0, 25] }), null, 'kind 25');
  assert.equal(boardFromAnswer({ ...view, extra: 1 }), null);
});
