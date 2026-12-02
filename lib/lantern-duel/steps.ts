/**
 * A battle's steps: reading the contract's step values, and replaying the
 * board from them so the page can show one step after another.
 *
 * The game's contract plays the battle (`contracts/lantern-duel/src/engine.rs`);
 * its answer `battle_board` carries every step since the start, one whole
 * number each, and the board where it stands. This file never plays a turn of
 * its own: it only reads what the contract wrote. One step packs into 32 bits:
 *
 *   bits 0-3 the type, bit 4 the side (0 the player, 1 the computer),
 *   bits 5-6 the lane (0-3), then five 4-bit fields f1-f5 at bits 8, 12, 16,
 *   20 and 24, and four flags at bits 28-31.
 *
 * The types are the engine's `STEP_*`. A card's attack and health, and a
 * lantern's light, in a step are what they are after that step, so the board
 * is replayed by setting them, never by doing the sums again.
 *
 * The one thing no step says is which cards strike on their side's next turn
 * (the answer's lanes carry it): a card does when it stood still through a
 * whole turn of its own side. So a side's standing cards are marked when its
 * turn is over: at the next turn's step, at an end that comes between turns
 * (8 turns each, or a side with no card), or when the steps stop while the
 * battle waits for the player. An end because a lantern went out comes in the
 * middle of a turn and marks nothing. A card just played, and the cards a move
 * touched, are not marked.
 *
 * Pure, with no network and no clock.
 */

import { DUEL_RULES, cardKind } from './cards.ts';

export type Side = 'player' | 'computer';

export type BattleResult = 'lost' | 'won' | 'draw';

/** Why a battle ended: a lantern went out, a side had no card left, or after 8 turns each. */
export type EndReason = 'lantern' | 'no-cards' | 'turns';

export type Step =
  | { readonly type: 'turn'; readonly side: Side; readonly turn: number; readonly glow: number }
  | { readonly type: 'play'; readonly side: Side; readonly lane: number; readonly kind: number; readonly attack: number; readonly health: number; readonly paid: number }
  | { readonly type: 'pay'; readonly side: Side; readonly paid: number; readonly light: number }
  | { readonly type: 'shift'; readonly side: Side; readonly from: number; readonly to: number; readonly swapped: boolean }
  | { readonly type: 'rest'; readonly side: Side }
  | { readonly type: 'boost'; readonly side: Side; readonly lane: number; readonly attack: number }
  | {
      readonly type: 'clash';
      readonly attacker: Side;
      readonly lane: number;
      readonly toBlocker: number;
      readonly toAttacker: number;
      readonly blockerHealth: number;
      readonly attackerHealth: number;
      readonly attackerSpark: boolean;
      readonly blockerSpark: boolean;
      readonly attackerFirst: boolean;
      readonly blockerFirst: boolean;
    }
  | {
      readonly type: 'lantern';
      readonly attacker: Side;
      readonly lane: number;
      readonly damage: number;
      /** The other side's lantern light after the hit (never below 0). */
      readonly light: number;
      readonly spark: boolean;
      /** The damage left over after felling a blocker, carried through to the lantern. */
      readonly breakthrough: boolean;
    }
  | { readonly type: 'mend'; readonly side: Side; readonly lane: number; readonly health: number }
  | { readonly type: 'end'; readonly result: BattleResult; readonly why: EndReason; readonly playerLight: number; readonly computerLight: number };

const RESULTS: readonly BattleResult[] = Object.freeze(['lost', 'won', 'draw']);
const REASONS: readonly EndReason[] = Object.freeze(['lantern', 'no-cards', 'turns']);

/** The other side. */
export function otherSide(side: Side): Side {
  return side === 'player' ? 'computer' : 'player';
}

/** One step value as a step, or `null` for 0 (no step) and for any value that is not a step. */
export function decodeStep(value: unknown): Step | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > 0xffffffff) return null;
  const type = value & 0xf;
  const side: Side = ((value >>> 4) & 1) === 0 ? 'player' : 'computer';
  const lane = (value >>> 5) & 3;
  const f1 = (value >>> 8) & 0xf;
  const f2 = (value >>> 12) & 0xf;
  const f3 = (value >>> 16) & 0xf;
  const f4 = (value >>> 20) & 0xf;
  const f5 = (value >>> 24) & 0xf;
  const flags = (value >>> 28) & 0xf;
  switch (type) {
    case 1:
      return f1 >= 1 && f1 <= DUEL_RULES.turnsEach && f2 >= DUEL_RULES.firstGlow && f2 <= DUEL_RULES.mostGlow
        ? { type: 'turn', side, turn: f1, glow: f2 }
        : null;
    case 2: {
      const kind = f1 + 16 * f2;
      return cardKind(kind) === null ? null : { type: 'play', side, lane, kind, attack: f3, health: f4, paid: f5 };
    }
    case 3:
      return { type: 'boost', side, lane, attack: f1 };
    case 4:
      return {
        type: 'clash',
        attacker: side,
        lane,
        toBlocker: f1,
        toAttacker: f2,
        blockerHealth: f3,
        attackerHealth: f4,
        attackerSpark: (flags & 1) !== 0,
        blockerSpark: (flags & 2) !== 0,
        attackerFirst: (flags & 4) !== 0,
        blockerFirst: (flags & 8) !== 0,
      };
    case 5:
      return { type: 'lantern', attacker: side, lane, damage: f1, light: f2, spark: (flags & 1) !== 0, breakthrough: (flags & 2) !== 0 };
    case 6:
      return { type: 'mend', side, lane, health: f1 };
    case 7: {
      const result = RESULTS[f1];
      const why = REASONS[f4];
      return result === undefined || why === undefined ? null : { type: 'end', result, why, playerLight: f2, computerLight: f3 };
    }
    case 8:
      return f1 > 3 || f1 === lane ? null : { type: 'shift', side, from: lane, to: f1, swapped: (flags & 1) !== 0 };
    case 9:
      return { type: 'rest', side };
    case 10:
      return f1 >= 1 ? { type: 'pay', side, paid: f1, light: f2 } : null;
    default:
      return null;
  }
}

/**
 * The steps of a battle's answer, or `null` when the values are not a
 * battle's steps: a value that is no step, an end step anywhere but last, or
 * more steps than a battle has.
 */
export function battleSteps(values: unknown): readonly Step[] | null {
  if (!Array.isArray(values) || values.length > DUEL_RULES.mostSteps) return null;
  const steps: Step[] = [];
  for (const value of values) {
    const step = decodeStep(value);
    if (step === null) return null;
    if (steps.length > 0 && steps[steps.length - 1].type === 'end') return null;
    steps.push(step);
  }
  return Object.freeze(steps);
}

/** A card on the board: its kind, its attack and health now, and whether it strikes on its side's next turn. */
export type BoardCard = { readonly kind: number; readonly attack: number; readonly health: number; readonly strikes: boolean };

export type BoardSide = {
  /** The four lanes; `null` is an empty lane. */
  readonly lanes: readonly (BoardCard | null)[];
  /** The last card kind that stood in each lane (0: none yet), so a step can name a card that just fell. */
  readonly last: readonly number[];
  readonly light: number;
};

/** The board as it stands after a step. */
export type Board = {
  /** Whose turn the last turn step began; `null` before the first. */
  readonly mover: Side | null;
  /** That side's own turn number, and its glow. */
  readonly turn: number;
  readonly glow: number;
  readonly player: BoardSide;
  readonly computer: BoardSide;
  readonly result: BattleResult | null;
  readonly why: EndReason | null;
};

function emptySide(): BoardSide {
  return Object.freeze({
    lanes: Object.freeze([null, null, null, null]),
    last: Object.freeze([0, 0, 0, 0]),
    light: DUEL_RULES.lanternLight,
  });
}

/** The board before the first step. */
export function startingBoard(): Board {
  return Object.freeze({ mover: null, turn: 0, glow: 0, player: emptySide(), computer: emptySide(), result: null, why: null });
}

function withLanes(side: BoardSide, changes: readonly (readonly [number, BoardCard | null])[]): BoardSide {
  const lanes = side.lanes.slice();
  const last = side.last.slice();
  for (const [lane, card] of changes) {
    lanes[lane] = card === null ? null : Object.freeze(card);
    if (card !== null) last[lane] = card.kind;
  }
  return Object.freeze({ lanes: Object.freeze(lanes), last: Object.freeze(last), light: side.light });
}

function withLight(side: BoardSide, light: number): BoardSide {
  return Object.freeze({ ...side, light });
}

function withSide(board: Board, side: Side, next: BoardSide): Board {
  return Object.freeze(side === 'player' ? { ...board, player: next } : { ...board, computer: next });
}

/** The side whose turn just ended marks its standing cards: each strikes on that side's next turn. */
function turnOver(board: Board): Board {
  if (board.mover === null) return board;
  const side = board[board.mover];
  const marked = side.lanes.map((card, lane) => [lane, card === null ? null : { ...card, strikes: true }] as const);
  return withSide(board, board.mover, withLanes(side, marked));
}

function standing(board: Board, side: Side, lane: number): BoardCard | null {
  return board[side].lanes[lane] ?? null;
}

/** The board after `step`, or `null` when the step does not fit the board (a card where none stands). */
export function applyStep(board: Board, step: Step): Board | null {
  switch (step.type) {
    case 'turn':
      return Object.freeze({ ...turnOver(board), mover: step.side, turn: step.turn, glow: step.glow });
    case 'play': {
      if (standing(board, step.side, step.lane) !== null) return null;
      const card = { kind: step.kind, attack: step.attack, health: step.health, strikes: false };
      return withSide(board, step.side, withLanes(board[step.side], [[step.lane, card]]));
    }
    case 'pay':
      return withSide(board, step.side, withLight(board[step.side], step.light));
    case 'shift': {
      const moving = standing(board, step.side, step.from);
      const there = standing(board, step.side, step.to);
      if (moving === null || (there !== null) !== step.swapped) return null;
      const changes: (readonly [number, BoardCard | null])[] = [
        [step.to, { ...moving, strikes: false }],
        [step.from, there === null ? null : { ...there, strikes: false }],
      ];
      return withSide(board, step.side, withLanes(board[step.side], changes));
    }
    case 'rest':
      return board;
    case 'boost': {
      const card = standing(board, step.side, step.lane);
      if (card === null) return null;
      return withSide(board, step.side, withLanes(board[step.side], [[step.lane, { ...card, attack: step.attack }]]));
    }
    case 'mend': {
      const card = standing(board, step.side, step.lane);
      if (card === null) return null;
      return withSide(board, step.side, withLanes(board[step.side], [[step.lane, { ...card, health: step.health }]]));
    }
    case 'clash': {
      const blockerSide = otherSide(step.attacker);
      const attacker = standing(board, step.attacker, step.lane);
      const blocker = standing(board, blockerSide, step.lane);
      if (attacker === null || blocker === null) return null;
      const afterAttacker = step.attackerHealth === 0 ? null : { ...attacker, health: step.attackerHealth };
      const afterBlocker = step.blockerHealth === 0 ? null : { ...blocker, health: step.blockerHealth };
      const once = withSide(board, step.attacker, withLanes(board[step.attacker], [[step.lane, afterAttacker]]));
      return withSide(once, blockerSide, withLanes(once[blockerSide], [[step.lane, afterBlocker]]));
    }
    case 'lantern': {
      const target = otherSide(step.attacker);
      return withSide(board, target, withLight(board[target], step.light));
    }
    case 'end': {
      const between = step.why === 'lantern' ? board : turnOver(board);
      return Object.freeze({
        ...between,
        player: withLight(between.player, step.playerLight),
        computer: withLight(between.computer, step.computerLight),
        result: step.result,
        why: step.why,
      });
    }
  }
}

/**
 * Every board of the steps: the start, then the board after each step, so
 * `boards[i]` is the board before step `i` and `boards[i + 1]` the one after.
 * `null` when a step does not fit the board.
 */
export function replay(steps: readonly Step[]): readonly Board[] | null {
  const boards: Board[] = [startingBoard()];
  for (const step of steps) {
    const next = applyStep(boards[boards.length - 1], step);
    if (next === null) return null;
    boards.push(next);
  }
  return Object.freeze(boards);
}

/**
 * The board after the last step, where the battle waits: when it is not over,
 * the last turn is over too, so its side's standing cards are marked.
 */
export function settledBoard(board: Board): Board {
  return board.result === null ? turnOver(board) : board;
}

/**
 * A lane as the contract's answer gives it: kind + 32 × attack + 1024 × health,
 * + 32768 when the card strikes on its side's next turn; 0 for an empty lane.
 * `undefined` when the value is no lane.
 */
export function laneCard(value: unknown): BoardCard | null | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= 65536) return undefined;
  if (value === 0) return null;
  const kind = value & 31;
  const attack = (value >>> 5) & 31;
  const health = (value >>> 10) & 31;
  if (cardKind(kind) === null || health === 0) return undefined;
  return Object.freeze({ kind, attack, health, strikes: (value & 32768) !== 0 });
}

/** The card kinds one side played, in the order it played them. */
export function playsOf(steps: readonly Step[], side: Side): readonly number[] {
  return steps.flatMap((step) => (step.type === 'play' && step.side === side ? [step.kind] : []));
}
