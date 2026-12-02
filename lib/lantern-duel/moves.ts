/**
 * A player's moves as the game's contract takes them: one code of 5 bits for
 * each move, the first move in the lowest bits of one whole number, 0 after
 * the last, at most 8 (`contracts/lantern-duel/src/engine.rs`, `move_at`).
 *
 *   1             rest
 *   2 + 4h + l    play the card in hand place h into lane l (2 to 17)
 *   18 + 3f + t   move the card in lane f to another lane, t counted without f (18 to 29)
 *
 * This file only reads and writes that format. Which moves the rules allow is
 * never worked out here: a battle's answer (`battle_board`) carries `allowed`,
 * one bit for each code the player may make next, and {@link allowedMoves}
 * only lists those bits as moves.
 *
 * Also here: keeping a battle's moves in this browser (`localStorage`), so a
 * reload goes on where it was. Pure, apart from the storage handed in.
 */

import { DUEL_RULES } from './cards.ts';

export const REST = 1;
const FIRST_PLAY = 2;
const FIRST_SHIFT = 18;
export const LAST_MOVE = 29;
const MOVE_BITS = BigInt(5);
const FIVE_BITS = BigInt(31);
const ZERO = BigInt(0);

export type Move =
  | { readonly type: 'rest'; readonly code: number }
  | { readonly type: 'play'; readonly code: number; readonly hand: number; readonly lane: number }
  | { readonly type: 'shift'; readonly code: number; readonly from: number; readonly to: number };

/** The move a code stands for, or `null` for 0 and any number that is no move. */
export function decodeMove(code: unknown): Move | null {
  if (typeof code !== 'number' || !Number.isInteger(code)) return null;
  if (code === REST) return Object.freeze({ type: 'rest', code });
  if (code >= FIRST_PLAY && code < FIRST_SHIFT) {
    const at = code - FIRST_PLAY;
    return Object.freeze({ type: 'play', code, hand: Math.floor(at / 4), lane: at % 4 });
  }
  if (code >= FIRST_SHIFT && code <= LAST_MOVE) {
    const at = code - FIRST_SHIFT;
    const from = Math.floor(at / 3);
    const to = at % 3;
    return Object.freeze({ type: 'shift', code, from, to: to >= from ? to + 1 : to });
  }
  return null;
}

/**
 * Every move a battle's `allowed` permits, lowest code first: exactly the
 * codes whose bit is set, and nothing else. `null` when a bit is set that is
 * no move.
 */
export function allowedMoves(allowed: number): readonly Move[] | null {
  if (!Number.isInteger(allowed) || allowed < 0 || allowed > 0xffffffff) return null;
  const moves: Move[] = [];
  for (let code = 0; code < 32; code += 1) {
    if (Math.floor(allowed / 2 ** code) % 2 === 0) continue;
    const move = decodeMove(code);
    if (move === null) return null;
    moves.push(move);
  }
  return Object.freeze(moves);
}

/** Whether `moves` is a list the contract can take: at most 8 codes, each one a move. */
export function isMoveList(moves: unknown): moves is readonly number[] {
  return Array.isArray(moves) && moves.length <= DUEL_RULES.mostMoves && moves.every((code) => decodeMove(code) !== null);
}

/** The codes packed into one whole number, the first in the lowest bits. `null` for a list that is not one. */
export function packMoves(moves: readonly number[]): bigint | null {
  if (!isMoveList(moves)) return null;
  let packed = ZERO;
  for (let at = moves.length - 1; at >= 0; at -= 1) packed = (packed << MOVE_BITS) | BigInt(moves[at]);
  return packed;
}

/** The codes of a packed whole number, or `null` when it is no list: a move after an empty place, or past the 8th. */
export function unpackMoves(packed: unknown): readonly number[] | null {
  if (typeof packed !== 'bigint' || packed < ZERO) return null;
  const moves: number[] = [];
  let rest = packed;
  let ended = false;
  for (let at = 0; at < DUEL_RULES.mostMoves; at += 1) {
    const code = Number(rest & FIVE_BITS);
    rest >>= MOVE_BITS;
    if (code === 0) {
      ended = true;
    } else if (ended || decodeMove(code) === null) {
      return null;
    } else {
      moves.push(code);
    }
  }
  return rest === ZERO ? Object.freeze(moves) : null;
}

/* ------------------------------------------------------------------------ */
/* Keeping the moves in this browser                                        */
/* ------------------------------------------------------------------------ */

/** The part of the browser's `localStorage` this uses. */
export type MoveStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Where one battle's moves are kept: by game, wallet and battle number. */
export function savedMovesKey(contractId: string, wallet: string, number: number): string {
  return `lantern-duel.moves.${contractId}.${wallet}.${number}`;
}

/** The moves kept for a battle, or an empty list when none are kept or what is kept is not a list. */
export function readSavedMoves(store: MoveStore | null, key: string): readonly number[] {
  if (store === null) return [];
  try {
    const kept = store.getItem(key);
    if (kept === null || kept === '') return [];
    const moves = kept.split(',').map(Number);
    return isMoveList(moves) ? Object.freeze(moves) : [];
  } catch {
    return [];
  }
}

/** Keeps a battle's moves; a browser that refuses keeps nothing, and the battle still goes on. */
export function saveMoves(store: MoveStore | null, key: string, moves: readonly number[]): void {
  if (store === null || !isMoveList(moves)) return;
  try {
    store.setItem(key, moves.join(','));
  } catch {
    // Nothing kept: a reload starts this battle's moves again.
  }
}

export function forgetMoves(store: MoveStore | null, key: string): void {
  if (store === null) return;
  try {
    store.removeItem(key);
  } catch {
    // Nothing to do: the next battle has another number.
  }
}

/** This browser's `localStorage`, or `null` where there is none or it may not be used. */
export function browserMoveStore(): MoveStore | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}
