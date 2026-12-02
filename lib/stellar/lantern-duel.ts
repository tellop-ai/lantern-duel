/**
 * The app's calls to its `lantern-duel` contract, the card battle game, built
 * only on the three general calls in `contract.ts` and the wallet's
 * `signWithWallet` (`docs/stellar/contracts.md`, "Calling it from the page").
 *
 *  - Reads (nothing signed, nothing changed): the shop, a player's numbers, a
 *    player's cards 25 at a time, one card's kind, a player's last pack and
 *    last battle, and a battle's board after the player's moves
 *    (`battle_board`: the contract plays the battle, the computer answering
 *    each move, and gives the board, the moves allowed next and every step).
 *    Every answer's shape is checked here; anything else is `unexpected-answer`.
 *  - Changes (signed in the connected wallet only): buying a pack, starting a
 *    battle, recording a battle's result. Each is prepared (a trial run on the
 *    network), signed in Varial, sent, and reports each step through `onStage`.
 *    The moves in between are reads: they ask the wallet nothing.
 *
 * **What a change gave is read after it, never taken from its trial run.** The
 * trial run draws other random numbers than the real one, so the cards of a
 * pack, a new battle and a prize card are known only once `sendCall`
 * succeeds: then the matching reading is made once, and counts only if its
 * number is the one expected. A change that went through but could not be read
 * yet is still a change that went through: it answers `ok: true` with its
 * `hash` and no result, so the page never offers to pay again for it.
 *
 * Every answer is `{ ok: true, ... }` or `{ ok: false, reason }` with `reason`
 * one of `STELLAR_PROBLEMS`, and `code` for the contract's own refusals.
 */

import { prepareCall, readContract, sendCall } from './contract.ts';
import type { ContractArgument, SentCall } from './contract.ts';
import { signWithWallet } from './freighter.ts';
import { isRecord } from './http.ts';
import { isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';
import { DUEL_RULES, cardKind } from '../lantern-duel/cards.ts';
import { allowedMoves, isMoveList, packMoves, unpackMoves } from '../lantern-duel/moves.ts';
import type { Move } from '../lantern-duel/moves.ts';
import { battleSteps, laneCard, replay } from '../lantern-duel/steps.ts';
import type { BattleResult, BoardCard, EndReason, Step } from '../lantern-duel/steps.ts';

/* ------------------------------------------------------------------------ */
/* Shapes                                                                   */
/* ------------------------------------------------------------------------ */

/** One card a player owns: its number on the network and its kind (1 to 24). */
export type DuelCard = { readonly id: number; readonly kind: number };

export type ShopInfo = {
  /** Who every pack's price is paid to. */
  readonly shopOwner: string;
  readonly moneyContract: string;
  /** Whole test XLM, 1 to 100. */
  readonly packPrice: number;
  readonly packSize: number;
  readonly cardsMade: number;
};

export type PlayerInfo = {
  readonly packs: number;
  /** Battles started. */
  readonly battles: number;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly cards: number;
  readonly prizesWon: number;
  /** A battle is started and waiting for its result: it is battle number `battles`. */
  readonly battleOpen: boolean;
};

export type PackRecord = {
  /** Counts the player's packs: the first is 1. */
  readonly number: number;
  readonly cards: readonly DuelCard[];
};

/** A player's battle: the one waiting for its result, or else the last one recorded. */
export type BattleRecord = {
  /** Counts the player's battles: the first is 1. */
  readonly number: number;
  /** The result is recorded. */
  readonly finished: boolean;
  /** Once recorded; `null` while the battle waits for its result. */
  readonly result: BattleResult | null;
  /** The kind of the prize card a win earned, or 0. */
  readonly prize: number;
  /** That prize card's number, or 0. */
  readonly prizeCard: number;
  readonly playerFirst: boolean;
  /** Once recorded, the player's moves. */
  readonly moves: readonly number[];
  /** The 4 card numbers the player used, in order. */
  readonly myCards: readonly number[];
  readonly myKinds: readonly number[];
  readonly theirKinds: readonly number[];
};

/** A battle where it stands after some of the player's moves (`battle_board`), in the page's own names. */
export type BoardView = {
  readonly number: number;
  /** The result is recorded. */
  readonly finished: boolean;
  readonly over: boolean;
  /** Once over; `null` before. */
  readonly result: BattleResult | null;
  readonly why: EndReason | null;
  readonly playerFirst: boolean;
  /** The player's moves the battle took. */
  readonly movesTaken: number;
  readonly playerLight: number;
  readonly computerLight: number;
  /** The player's glow for their next move (0 once over). */
  readonly glow: number;
  readonly playerTurns: number;
  readonly computerTurns: number;
  /** The player's 4 card numbers, in the order picked. */
  readonly myCards: readonly number[];
  /** The kinds still in the player's hand, in the order picked; 0 once played. */
  readonly myHand: readonly number[];
  /** How many cards the computer still holds. */
  readonly theirHand: number;
  readonly myLanes: readonly (BoardCard | null)[];
  readonly theirLanes: readonly (BoardCard | null)[];
  /** The moves the player may make next, exactly those the contract's `allowed` gives (none once over). */
  readonly moves: readonly Move[];
  /** Every step since the start. */
  readonly steps: readonly Step[];
};

export type DuelFailure = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

const U32_MAX = 4_294_967_295;
const RESULTS: readonly BattleResult[] = Object.freeze(['lost', 'won', 'draw']);
const REASONS: readonly EndReason[] = Object.freeze(['lantern', 'no-cards', 'turns']);

function isU32(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= U32_MAX;
}

function isKind(value: unknown): value is number {
  return cardKind(value) !== null;
}

/** A whole number from 0 to `most`. */
function upTo(value: unknown, most: number): value is number {
  return isU32(value) && value <= most;
}

/** A struct as the SDK reads it: an object with exactly these keys. */
function struct(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!isRecord(value) || Array.isArray(value)) return null;
  const own = Object.keys(value).sort();
  const wanted = [...keys].sort();
  return own.length === wanted.length && own.every((key, at) => key === wanted[at]) ? value : null;
}

function listOf<T>(value: unknown, each: (item: unknown) => T | null, most: number): readonly T[] | null {
  if (!Array.isArray(value) || value.length > most) return null;
  const items: T[] = [];
  for (const item of value) {
    const read = each(item);
    if (read === null) return null;
    items.push(read);
  }
  return Object.freeze(items);
}

/** Exactly `count` items, each read by `each`. */
function exactly<T>(value: unknown, each: (item: unknown) => T | null, count: number): readonly T[] | null {
  const items = listOf(value, each, count);
  return items !== null && items.length === count ? items : null;
}

const asU32 = (value: unknown): number | null => (isU32(value) ? value : null);
const asKind = (value: unknown): number | null => (isKind(value) ? value : null);

/** `{ id, kind }`, a card a player owns. */
export function cardFromAnswer(value: unknown): DuelCard | null {
  const card = struct(value, ['id', 'kind']);
  if (card === null || !isU32(card.id) || !isKind(card.kind)) return null;
  return Object.freeze({ id: card.id, kind: card.kind });
}

export function shopFromAnswer(value: unknown): ShopInfo | null {
  const shop = struct(value, ['shop_owner', 'money_contract', 'pack_price', 'pack_size', 'cards_made']);
  if (shop === null) return null;
  const { shop_owner: shopOwner, money_contract: moneyContract, pack_price: packPrice, pack_size: packSize, cards_made: cardsMade } = shop;
  if (!(isAccountAddress(shopOwner) || isContractAddress(shopOwner)) || !isContractAddress(moneyContract)) return null;
  if (!isU32(packPrice) || packPrice < 1 || packPrice > 100) return null;
  if (packSize !== DUEL_RULES.packSize || !isU32(cardsMade)) return null;
  return Object.freeze({ shopOwner, moneyContract, packPrice, packSize, cardsMade });
}

export function playerFromAnswer(value: unknown): PlayerInfo | null {
  const player = struct(value, ['packs', 'battles', 'wins', 'losses', 'draws', 'cards', 'prizes_won', 'battle_open']);
  if (player === null) return null;
  const numbers = [player.packs, player.battles, player.wins, player.losses, player.draws, player.cards, player.prizes_won];
  if (!numbers.every(isU32) || typeof player.battle_open !== 'boolean') return null;
  // An open battle is one that was started.
  if (player.battle_open && player.battles === 0) return null;
  return Object.freeze({
    packs: player.packs as number,
    battles: player.battles as number,
    wins: player.wins as number,
    losses: player.losses as number,
    draws: player.draws as number,
    cards: player.cards as number,
    prizesWon: player.prizes_won as number,
    battleOpen: player.battle_open,
  });
}

/** `last_pack`'s answer: `null` before the first pack, otherwise the pack. `undefined` when it is neither. */
export function packFromAnswer(value: unknown): PackRecord | null | undefined {
  if (value === null || value === undefined) return null;
  const pack = struct(value, ['number', 'cards']);
  if (pack === null || !isU32(pack.number) || pack.number < 1) return undefined;
  const cards = exactly(pack.cards, cardFromAnswer, DUEL_RULES.packSize);
  if (cards === null) return undefined;
  return Object.freeze({ number: pack.number, cards });
}

/** The battle's random bytes, kept by the contract: read for their shape only, never used here. */
function isBattleBytes(value: unknown): boolean {
  return value instanceof Uint8Array && value.length === 160;
}

/** `last_battle`'s answer: `null` before the first battle, otherwise the battle. `undefined` when it is neither. */
export function battleFromAnswer(value: unknown): BattleRecord | null | undefined {
  if (value === null || value === undefined) return null;
  const battle = struct(value, [
    'number', 'finished', 'result', 'prize', 'prize_card', 'player_first', 'moves', 'my_cards', 'my_kinds', 'their_kinds', 'rolls',
  ]);
  if (battle === null || !isU32(battle.number) || battle.number < 1) return undefined;
  if (typeof battle.finished !== 'boolean' || typeof battle.player_first !== 'boolean' || !isBattleBytes(battle.rolls)) return undefined;
  const moves = unpackMoves(battle.moves);
  const myCards = exactly(battle.my_cards, asU32, DUEL_RULES.handSize);
  const myKinds = exactly(battle.my_kinds, asKind, DUEL_RULES.handSize);
  const theirKinds = exactly(battle.their_kinds, asKind, DUEL_RULES.handSize);
  if (moves === null || myCards === null || myKinds === null || theirKinds === null) return undefined;
  if (new Set(myCards).size !== myCards.length || !isU32(battle.prize) || !isU32(battle.prize_card)) return undefined;
  let result: BattleResult | null = null;
  if (battle.finished) {
    result = isU32(battle.result) ? (RESULTS[battle.result] ?? null) : null;
    if (result === null || moves.length === 0) return undefined;
    // A prize comes with a win, and only with a win.
    if (result === 'won' ? !isKind(battle.prize) : battle.prize !== 0 || battle.prize_card !== 0) return undefined;
  } else if (battle.result !== 0 || battle.prize !== 0 || battle.prize_card !== 0 || moves.length !== 0) {
    return undefined;
  }
  return Object.freeze({
    number: battle.number,
    finished: battle.finished,
    result,
    prize: battle.prize,
    prizeCard: battle.prize_card,
    playerFirst: battle.player_first,
    moves,
    myCards,
    myKinds,
    theirKinds,
  });
}

const asHandPlace = (value: unknown): number | null => (value === 0 || isKind(value) ? (value as number) : null);
const asLane = (value: unknown): BoardCard | null | 'none' => {
  const card = laneCard(value);
  return card === undefined ? null : (card ?? 'none');
};
const lanesOf = (value: unknown): readonly (BoardCard | null)[] | null => {
  const lanes = exactly(value, asLane, DUEL_RULES.lanes);
  return lanes === null ? null : Object.freeze(lanes.map((lane) => (lane === 'none' ? null : lane)));
};

/**
 * `battle_board`'s answer, and the example battle's views in
 * `lib/lantern-duel/example-battle.json` (the same names), or `null` when it is
 * not a battle's board. Its shape and ranges only: the rules are the contract's.
 */
export function boardFromAnswer(value: unknown): BoardView | null {
  const view = struct(value, [
    'number', 'finished', 'over', 'result', 'why', 'player_first', 'moves_taken', 'player_light', 'computer_light', 'glow',
    'player_turns', 'computer_turns', 'my_cards', 'my_hand', 'their_hand', 'my_lanes', 'their_lanes', 'allowed', 'steps',
  ]);
  if (view === null || !isU32(view.number) || view.number < 1) return null;
  const { finished, over, player_first: playerFirst } = view;
  if (typeof finished !== 'boolean' || typeof over !== 'boolean' || typeof playerFirst !== 'boolean') return null;
  const { moves_taken: movesTaken, player_light: playerLight, computer_light: computerLight, glow } = view;
  if (!upTo(movesTaken, DUEL_RULES.mostMoves) || !upTo(playerLight, DUEL_RULES.lanternLight) || !upTo(computerLight, DUEL_RULES.lanternLight)) return null;
  const { player_turns: playerTurns, computer_turns: computerTurns, their_hand: theirHand } = view;
  if (!upTo(playerTurns, DUEL_RULES.turnsEach) || !upTo(computerTurns, DUEL_RULES.turnsEach) || !upTo(theirHand, DUEL_RULES.handSize)) return null;
  if (!isU32(view.result) || !isU32(view.why) || !isU32(view.allowed)) return null;
  const myCards = exactly(view.my_cards, asU32, DUEL_RULES.handSize);
  const myHand = exactly(view.my_hand, asHandPlace, DUEL_RULES.handSize);
  const myLanes = lanesOf(view.my_lanes);
  const theirLanes = lanesOf(view.their_lanes);
  const moves = allowedMoves(view.allowed);
  const steps = battleSteps(view.steps);
  if (myCards === null || myHand === null || myLanes === null || theirLanes === null || moves === null || steps === null) return null;
  if (replay(steps) === null) return null;
  const end = steps.length === 0 ? undefined : steps[steps.length - 1];
  let result: BattleResult | null = null;
  let why: EndReason | null = null;
  if (over) {
    result = RESULTS[view.result] ?? null;
    why = REASONS[view.why] ?? null;
    // Over: nothing more to do, and the end step says the same as the answer.
    if (result === null || why === null || view.allowed !== 0 || glow !== 0) return null;
    if (end === undefined || end.type !== 'end' || end.result !== result || end.why !== why) return null;
    if (end.playerLight !== playerLight || end.computerLight !== computerLight) return null;
  } else {
    // Not over: there is always something to do, and nothing has ended.
    if (view.result !== 0 || view.why !== 0 || moves.length === 0 || end?.type === 'end') return null;
    if (!isU32(glow) || glow < DUEL_RULES.firstGlow || glow > DUEL_RULES.mostGlow) return null;
  }
  if (finished && !over) return null;
  return Object.freeze({
    number: view.number,
    finished,
    over,
    result,
    why,
    playerFirst,
    movesTaken,
    playerLight,
    computerLight,
    glow: glow as number,
    playerTurns,
    computerTurns,
    myCards,
    myHand,
    theirHand,
    myLanes,
    theirLanes,
    moves,
    steps,
  });
}

/** The example battle the page shows with no wallet: the moves chosen and the board after each. */
export type ExampleBattle = { readonly moves: readonly number[]; readonly views: readonly BoardView[] };

/**
 * `lib/lantern-duel/example-battle.json`, a battle the contract's own code
 * played, read as the page reads a live one; `null` when it is not one: each
 * view one move further than the one before, by a move that view allowed,
 * its steps going on from the last, and over at the end.
 */
export function exampleFromFile(value: unknown): ExampleBattle | null {
  if (!isRecord(value) || !isMoveList(value.moves) || !Array.isArray(value.views)) return null;
  const moves = Object.freeze([...value.moves]);
  const views = listOf(value.views, boardFromAnswer, DUEL_RULES.mostMoves + 1);
  if (views === null || views.length !== moves.length + 1 || !views[views.length - 1].over) return null;
  for (let at = 0; at < moves.length; at += 1) {
    const before = views[at];
    const after = views[at + 1];
    if (before.movesTaken !== at || after.movesTaken !== at + 1 || !before.moves.some((move) => move.code === moves[at])) return null;
    if (!follows(before, after)) return null;
  }
  return Object.freeze({ moves, views });
}

/** Whether `after` is the same battle as `before`, one or more moves on: the same number and cards, its steps going on from the earlier ones. */
export function follows(before: BoardView, after: BoardView): boolean {
  if (after.number !== before.number || after.steps.length < before.steps.length) return false;
  if (!after.myCards.every((id, at) => id === before.myCards[at])) return false;
  return before.steps.every((step, at) => JSON.stringify(step) === JSON.stringify(after.steps[at]));
}

/* ------------------------------------------------------------------------ */
/* Reading                                                                  */
/* ------------------------------------------------------------------------ */

const UNEXPECTED: DuelFailure = Object.freeze({ ok: false, reason: 'unexpected-answer' });
const NOT_A_WALLET: DuelFailure = Object.freeze({ ok: false, reason: 'invalid-address' });
const NOT_A_VALUE: DuelFailure = Object.freeze({ ok: false, reason: 'invalid-value' });

const walletArgument = (wallet: string): ContractArgument => ({ type: 'address', value: wallet });
const u32Argument = (value: number): ContractArgument => ({ type: 'u32', value: String(value) });
const movesArgument = (packed: bigint): ContractArgument => ({ type: 'u64', value: packed });

/**
 * A new random whole number for one pack or one recorded win (`pick`): the
 * contract mixes it into the new cards' numbers, so nobody can know them before
 * the call and take them first. A fresh one for every preparing; it is part of
 * what the wallet signs, so the trial run and the real run use the same one.
 */
export function newPick(): number {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
}

async function read<T>(
  contractId: string,
  method: string,
  args: readonly ContractArgument[],
  check: (value: unknown) => T | undefined,
  endpoints?: Endpoints,
): Promise<{ readonly ok: true; readonly value: T } | DuelFailure> {
  const reading = await readContract(contractId, method, args, endpoints);
  if (!reading.ok) return reading.code === undefined ? { ok: false, reason: reading.reason } : { ok: false, reason: reading.reason, code: reading.code };
  const value = check(reading.value);
  return value === undefined ? UNEXPECTED : { ok: true, value };
}

const orUndefined = <T>(value: T | null): T | undefined => (value === null ? undefined : value);

/** The shop: who is paid, the pack price, how many cards exist. The one reading the page makes as it loads. */
export async function readShop(contractId: string, endpoints?: Endpoints) {
  const answer = await read(contractId, 'shop_info', [], (value) => orUndefined(shopFromAnswer(value)), endpoints);
  return answer.ok ? ({ ok: true, shop: answer.value } as const) : answer;
}

/** What `wallet` has done in the game, how many cards it holds and whether a battle waits for its result. */
export async function readPlayer(contractId: string, wallet: string, endpoints?: Endpoints) {
  if (!isAccountAddress(wallet)) return NOT_A_WALLET;
  const answer = await read(contractId, 'player_info', [walletArgument(wallet)], (value) => orUndefined(playerFromAnswer(value)), endpoints);
  return answer.ok ? ({ ok: true, player: answer.value } as const) : answer;
}

/** Up to 25 of `wallet`'s cards, from place `start` in its collection (0 is the first). */
export async function readCards(contractId: string, wallet: string, start: number, endpoints?: Endpoints) {
  if (!isAccountAddress(wallet)) return NOT_A_WALLET;
  if (!isU32(start)) return NOT_A_VALUE;
  const args = [walletArgument(wallet), u32Argument(start), u32Argument(DUEL_RULES.cardsPerReading)];
  const answer = await read(contractId, 'cards_of', args, (value) => orUndefined(listOf(value, cardFromAnswer, DUEL_RULES.cardsPerReading)), endpoints);
  return answer.ok ? ({ ok: true, cards: answer.value } as const) : answer;
}

/** The kind of card number `id`. An unknown card is the contract's refusal 904. */
export async function readCardKind(contractId: string, id: number, endpoints?: Endpoints) {
  if (!isU32(id)) return NOT_A_VALUE;
  const answer = await read(contractId, 'card_kind', [u32Argument(id)], (value) => (isKind(value) ? value : undefined), endpoints);
  return answer.ok ? ({ ok: true, kind: answer.value } as const) : answer;
}

/** `wallet`'s last pack, or `null` before its first. */
export async function readLastPack(contractId: string, wallet: string, endpoints?: Endpoints) {
  if (!isAccountAddress(wallet)) return NOT_A_WALLET;
  const answer = await read(contractId, 'last_pack', [walletArgument(wallet)], packFromAnswer, endpoints);
  return answer.ok ? ({ ok: true, pack: answer.value } as const) : answer;
}

/** `wallet`'s battle waiting for its result, or else its last one recorded, or `null` before its first. */
export async function readLastBattle(contractId: string, wallet: string, endpoints?: Endpoints) {
  if (!isAccountAddress(wallet)) return NOT_A_WALLET;
  const answer = await read(contractId, 'last_battle', [walletArgument(wallet)], battleFromAnswer, endpoints);
  return answer.ok ? ({ ok: true, battle: answer.value } as const) : answer;
}

/**
 * `wallet`'s battle after `moves` (codes, the first first), the computer
 * answering each one: the board, the moves allowed next and every step. A
 * read nobody signs. A list that is not one is refused before the network.
 */
export async function readBoard(contractId: string, wallet: string, moves: readonly number[], endpoints?: Endpoints) {
  if (!isAccountAddress(wallet)) return NOT_A_WALLET;
  const packed = packMoves(moves);
  if (packed === null) return NOT_A_VALUE;
  const answer = await read(contractId, 'battle_board', [walletArgument(wallet), movesArgument(packed)], (value) => orUndefined(boardFromAnswer(value)), endpoints);
  return answer.ok ? ({ ok: true, board: answer.value } as const) : answer;
}

/* ------------------------------------------------------------------------ */
/* Reading what a change gave                                               */
/* ------------------------------------------------------------------------ */

/** What was read after a change: the result, or why it could not be read yet. */
export type AfterChange<T> = { readonly ok: true; readonly value: T } | DuelFailure;

/** The pack a buy just opened: `last_pack`, counted only when its number is `packsBefore + 1`. */
export async function readPackAfter(contractId: string, wallet: string, packsBefore: number, endpoints?: Endpoints): Promise<AfterChange<PackRecord>> {
  const answer = await readLastPack(contractId, wallet, endpoints);
  if (!answer.ok) return answer;
  return answer.pack !== null && answer.pack.number === packsBefore + 1 ? { ok: true, value: answer.pack } : UNEXPECTED;
}

/**
 * The battle just started, at its first move: `battle_board` with no moves,
 * counted only when its number is `battlesBefore + 1`, it waits for its
 * result and it uses exactly the cards picked, in their order.
 */
export async function readStartAfter(
  contractId: string,
  wallet: string,
  battlesBefore: number,
  picked: readonly number[],
  endpoints?: Endpoints,
): Promise<AfterChange<BoardView>> {
  const answer = await readBoard(contractId, wallet, [], endpoints);
  if (!answer.ok) return answer;
  const board = answer.board;
  const same = board.number === battlesBefore + 1 && !board.finished && board.movesTaken === 0 && board.myCards.every((id, at) => id === picked[at]);
  return same ? { ok: true, value: board } : UNEXPECTED;
}

/** The battle just recorded: `last_battle`, counted only when it is battle `number`, recorded, with exactly these moves. */
export async function readRecordAfter(
  contractId: string,
  wallet: string,
  number: number,
  moves: readonly number[],
  endpoints?: Endpoints,
): Promise<AfterChange<BattleRecord>> {
  const answer = await readLastBattle(contractId, wallet, endpoints);
  if (!answer.ok) return answer;
  const battle = answer.battle;
  const same = battle !== null && battle.number === number && battle.finished && battle.moves.length === moves.length && battle.moves.every((code, at) => code === moves[at]);
  return same && battle !== null ? { ok: true, value: battle } : UNEXPECTED;
}

/* ------------------------------------------------------------------------ */
/* Changes                                                                  */
/* ------------------------------------------------------------------------ */

/** A change's three steps, as the kit's wallet buttons show them (`app/wallet-wait.ts`). */
export type DuelStage = 'preparing' | 'approving' | 'sending';

/** A change that did not go through. `hash` is set when it reached the network, or may still go through. */
export type ChangeFailure = DuelFailure & { readonly hash: string | null };

/** A change that went through, and what was read after it (`after` is a failure when it could not be read yet). */
export type ChangeDone<T> = { readonly ok: true; readonly hash: string; readonly after: AfterChange<T> };

const NO_STAGE = (): void => {};

function failed(answer: { readonly reason: StellarProblem; readonly code?: number }, hash: string | null = null): ChangeFailure {
  return answer.code === undefined ? { ok: false, reason: answer.reason, hash } : { ok: false, reason: answer.reason, code: answer.code, hash };
}

/** A sent call that did not go through, as the kit's own sender words it: one that may still go through keeps its hash. */
function sendFailure(sent: Exclude<SentCall, { readonly ok: true }>): ChangeFailure {
  if (sent.status === 'pending') return { ok: false, reason: 'still-pending', hash: sent.hash ?? null };
  return failed(sent, sent.status === 'failed' ? (sent.hash ?? null) : null);
}

/** Sends what the wallet signed; once it went through, reads what it gave with `readAfter`. */
async function finish<T>(
  signedXdr: string,
  readAfter: () => Promise<AfterChange<T>>,
  endpoints?: Endpoints,
): Promise<ChangeDone<T> | ChangeFailure> {
  const sent = await sendCall(signedXdr, endpoints);
  if (!sent.ok) return sendFailure(sent);
  return { ok: true, hash: sent.hash, after: await readAfter() };
}

async function change<T>(
  wallet: string,
  prepare: () => ReturnType<typeof prepareCall>,
  send: (signedXdr: string) => Promise<ChangeDone<T> | ChangeFailure>,
  onStage: (stage: DuelStage) => void,
): Promise<ChangeDone<T> | ChangeFailure> {
  onStage('preparing');
  const prepared = await prepare();
  if (!prepared.ok) return failed(prepared);
  onStage('approving');
  const signed = await signWithWallet(prepared.xdr, wallet);
  if (!signed.ok) return failed(signed);
  onStage('sending');
  return send(signed.signedXdr);
}

/** Buying a pack, prepared for `wallet` to sign: it pays the pack price in test XLM to the shop's owner. */
export function prepareBuyPack(contractId: string, wallet: string, endpoints?: Endpoints) {
  return prepareCall(contractId, 'buy_pack', [walletArgument(wallet), u32Argument(newPick())], wallet, endpoints);
}

/** Sends a signed pack buy; once it went through, reads the pack it opened. */
export function sendBuyPack(contractId: string, wallet: string, signedXdr: string, packsBefore: number, endpoints?: Endpoints) {
  return finish(signedXdr, () => readPackAfter(contractId, wallet, packsBefore, endpoints), endpoints);
}

/** Buys a pack: prepared, approved in Varial, sent, then the pack read. `packsBefore` is the player's packs before the press. */
export function buyPack(
  contractId: string,
  wallet: string,
  packsBefore: number,
  onStage: (stage: DuelStage) => void = NO_STAGE,
  endpoints?: Endpoints,
) {
  return change(wallet, () => prepareBuyPack(contractId, wallet, endpoints), (signed) => sendBuyPack(contractId, wallet, signed, packsBefore, endpoints), onStage);
}

/** Whether `picked` is 4 different card numbers. */
function isHand(picked: readonly number[]): boolean {
  return picked.length === DUEL_RULES.handSize && picked.every(isU32) && new Set(picked).size === picked.length;
}

/** Starting a battle with the 4 cards `picked`, in that order, prepared for `wallet` to sign. */
export async function prepareStartBattle(contractId: string, wallet: string, picked: readonly number[], endpoints?: Endpoints) {
  if (!isHand(picked)) return { ok: false, reason: 'invalid-value' } as const;
  return prepareCall(contractId, 'start_battle', [walletArgument(wallet), ...picked.map(u32Argument)], wallet, endpoints);
}

/** Sends a signed start; once it went through, reads the new battle's board before the first move. */
export function sendStartBattle(
  contractId: string,
  wallet: string,
  signedXdr: string,
  battlesBefore: number,
  picked: readonly number[],
  endpoints?: Endpoints,
) {
  return finish(signedXdr, () => readStartAfter(contractId, wallet, battlesBefore, picked, endpoints), endpoints);
}

/** Starts a battle with `picked`, in order: prepared, approved in Varial, sent, then its board read. */
export function startBattle(
  contractId: string,
  wallet: string,
  picked: readonly number[],
  battlesBefore: number,
  onStage: (stage: DuelStage) => void = NO_STAGE,
  endpoints?: Endpoints,
) {
  return change(
    wallet,
    () => prepareStartBattle(contractId, wallet, picked, endpoints),
    (signed) => sendStartBattle(contractId, wallet, signed, battlesBefore, picked, endpoints),
    onStage,
  );
}

/** Recording battle `number`'s result, played with `moves`, prepared for `wallet` to sign. A win's prize card is made at once. */
export async function prepareFinishBattle(contractId: string, wallet: string, number: number, moves: readonly number[], endpoints?: Endpoints) {
  const packed = packMoves(moves);
  if (!isU32(number) || packed === null || moves.length === 0) return { ok: false, reason: 'invalid-value' } as const;
  const args = [walletArgument(wallet), u32Argument(number), movesArgument(packed), u32Argument(newPick())];
  return prepareCall(contractId, 'finish_battle', args, wallet, endpoints);
}

/** Sends a signed recording; once it went through, reads the battle again: its result and any prize card. */
export function sendFinishBattle(contractId: string, wallet: string, signedXdr: string, number: number, moves: readonly number[], endpoints?: Endpoints) {
  return finish(signedXdr, () => readRecordAfter(contractId, wallet, number, moves, endpoints), endpoints);
}

/** Records a battle's result: prepared, approved in Varial, sent, then the battle read again. */
export function finishBattle(
  contractId: string,
  wallet: string,
  number: number,
  moves: readonly number[],
  onStage: (stage: DuelStage) => void = NO_STAGE,
  endpoints?: Endpoints,
) {
  return change(
    wallet,
    () => prepareFinishBattle(contractId, wallet, number, moves, endpoints),
    (signed) => sendFinishBattle(contractId, wallet, signed, number, moves, endpoints),
    onStage,
  );
}
