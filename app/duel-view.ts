/**
 * What Lantern Duel's screens show, decided from what they know, and the words
 * for it: card names, refusals, a battle's moves and steps.
 *
 * Every word is a message key written out in full (`lib/i18n/locales/`), never
 * built at run time, so Tellop's word checks can see each one. The screens in
 * `duel-*.tsx` draw what these functions answer; the checks in
 * `tests/lantern-duel-view.test.mjs` hold them without a browser, a wallet or
 * a network.
 *
 * Pure, with no network and no clock.
 */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { DUEL_RULES, cardKind } from '../lib/lantern-duel/cards.ts';
import type { Ability, Rarity } from '../lib/lantern-duel/cards.ts';
import type { Move } from '../lib/lantern-duel/moves.ts';
import { otherSide } from '../lib/lantern-duel/steps.ts';
import type { BattleResult, Board, Side, Step } from '../lib/lantern-duel/steps.ts';
import { balanceToStroops, toStroops } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { problemWords } from './stellar-problems.ts';

/* ------------------------------------------------------------------------ */
/* Cards                                                                    */
/* ------------------------------------------------------------------------ */

/** A card kind's name; a number the set does not have reads as "an unknown card". */
export function cardName(kind: number, locale: Locale): string {
  const card = cardKind(kind);
  return card === null ? t('duel.card.unknown', locale) : t(card.nameKey, locale);
}

const RARITY_KEYS: Readonly<Record<Rarity, string>> = Object.freeze({
  common: 'duel.rarity.common',
  rare: 'duel.rarity.rare',
  epic: 'duel.rarity.epic',
  legendary: 'duel.rarity.legendary',
});

export function rarityWords(rarity: Rarity, locale: Locale): string {
  return t(RARITY_KEYS[rarity], locale);
}

const ABILITY_KEYS: Readonly<Record<Ability, string>> = Object.freeze({
  none: 'duel.ability.none',
  guard: 'duel.ability.guard',
  swift: 'duel.ability.swift',
  mend: 'duel.ability.mend',
  breakthrough: 'duel.ability.breakthrough',
  spark: 'duel.ability.spark',
  kindle: 'duel.ability.kindle',
});

const ABILITY_RULE_KEYS: Readonly<Record<Ability, string>> = Object.freeze({
  none: 'duel.abilityRule.none',
  guard: 'duel.abilityRule.guard',
  swift: 'duel.abilityRule.swift',
  mend: 'duel.abilityRule.mend',
  breakthrough: 'duel.abilityRule.breakthrough',
  spark: 'duel.abilityRule.spark',
  kindle: 'duel.abilityRule.kindle',
});

export function abilityWords(ability: Ability, locale: Locale): string {
  return t(ABILITY_KEYS[ability], locale);
}

export function abilityRule(ability: Ability, locale: Locale): string {
  return t(ABILITY_RULE_KEYS[ability], locale);
}

/* ------------------------------------------------------------------------ */
/* Refusals                                                                 */
/* ------------------------------------------------------------------------ */

/** The game's own refusal numbers (`contracts/lantern-duel/src/lib.rs`, `Error`), each with its own words. */
export const DUEL_REFUSAL_KEYS: Readonly<Record<number, string>> = Object.freeze({
  900: 'duel.refused.priceOutOfRange',
  901: 'duel.refused.shopOwnerIsTheGame',
  902: 'duel.refused.moneyIsTheGame',
  903: 'duel.refused.notEnoughTestMoney',
  904: 'duel.refused.unknownCard',
  905: 'duel.refused.notYourCard',
  906: 'duel.refused.sameCardTwice',
  909: 'duel.refused.noBattleOpen',
  910: 'duel.refused.wrongBattle',
  911: 'duel.refused.illegalMove',
  912: 'duel.refused.battleNotOver',
  913: 'duel.refused.movesAfterEnd',
  914: 'duel.refused.movesNotWellFormed',
});

/** The refusals that say the moves themselves do not fit the battle: kept moves that meet one start again from nothing. */
export const MOVES_REFUSED: readonly number[] = Object.freeze([911, 913, 914]);

/** The test money's own contract refuses with small numbers of its own (10: not enough to spend). */
const TEST_MONEY_CODES = Object.freeze({ lowest: 1, highest: 15 });

/**
 * The words for a call that did not go through: the game's own for its
 * refusals, the kit's for the rest. A change that reached the network (it has
 * a `hash`) and failed there with no number of the contract's own most likely
 * met records that moved after its trial run, for example a card someone sent
 * the player while they approved it: trying again works, so the words say so.
 */
export function failureWords(
  failure: { readonly reason: StellarProblem; readonly code?: number; readonly hash?: string | null },
  locale: Locale,
): string {
  const { reason, code, hash } = failure;
  if (typeof hash === 'string' && hash !== '' && code === undefined && (reason === 'call-refused' || reason === 'rejected')) {
    return t('duel.refused.changedMeanwhile', locale);
  }
  if (reason === 'call-refused' && code !== undefined) {
    if (Object.hasOwn(DUEL_REFUSAL_KEYS, code)) return t(DUEL_REFUSAL_KEYS[code], locale);
    if (code >= TEST_MONEY_CODES.lowest && code <= TEST_MONEY_CODES.highest) return t('duel.refused.notEnoughTestMoney', locale);
  }
  return problemWords(reason, locale);
}

/* ------------------------------------------------------------------------ */
/* Decisions                                                                */
/* ------------------------------------------------------------------------ */

/**
 * Where the next reading of a player's cards starts, 25 at a time, or `null`
 * when every card is shown: `loaded` cards are on screen, `total` held.
 */
export function nextCardsStart(loaded: number, total: number): number | null {
  return loaded < total ? loaded : null;
}

/** The 4 cards picked for a battle, in order, after a press on card `id`: picked again, it leaves; otherwise it joins, up to 4. */
export function togglePick(picked: readonly number[], id: number): readonly number[] {
  if (picked.includes(id)) return picked.filter((other) => other !== id);
  return picked.length >= DUEL_RULES.handSize ? picked : [...picked, id];
}

/**
 * Whether a wallet holding `testMoney` (the kit's balance text, "12.5") has at
 * least the pack price, `packPrice` whole test XLM. The network's own small fee
 * comes on top, which the network decides; a wallet short of the price itself
 * is not offered the button.
 */
export function canAffordPack(testMoney: string, packPrice: number): boolean {
  const held = balanceToStroops(testMoney);
  const price = toStroops(String(packPrice));
  return held !== null && price !== null && held >= price;
}

/* ------------------------------------------------------------------------ */
/* A battle's moves and steps in words                                      */
/* ------------------------------------------------------------------------ */

/**
 * The light a card in hand would take from the player's lantern if played
 * with `glow`: what its cost leaves over (shown before the press; whether the
 * play is allowed at all is the contract's `allowed`, never this).
 */
export function lightToPay(kind: number, glow: number): number {
  const card = cardKind(kind);
  return card === null ? 0 : Math.max(0, card.cost - glow);
}

/** What playing a hand card costs, in one line: all from glow, or how much light it takes from the lantern. */
export function costWords(kind: number, glow: number, locale: Locale): string {
  const card = cardKind(kind);
  if (card === null) return cardName(kind, locale);
  const light = lightToPay(kind, glow);
  return light === 0
    ? t('duel.turn.costGlow', locale, { cost: String(card.cost) })
    : t('duel.turn.costLight', locale, { cost: String(card.cost), light: String(light) });
}

/** A move the player chose, in one sentence: `hand` is the kinds in hand, `lanes` the player's lanes, both before the move. */
export function moveWords(
  move: Move,
  hand: readonly number[],
  lanes: readonly ({ readonly kind: number } | null)[],
  locale: Locale,
): string {
  if (move.type === 'rest') return t('duel.move.rest', locale);
  if (move.type === 'play') return t('duel.move.play', locale, { card: cardName(hand[move.hand] ?? 0, locale), lane: String(move.lane + 1) });
  return t('duel.move.shift', locale, {
    card: cardName(lanes[move.from]?.kind ?? 0, locale),
    from: String(move.from + 1),
    to: String(move.to + 1),
  });
}

/** What the player chose on their turn: a card in hand to play, or a card of theirs on the board to move. */
export type Chosen = { readonly kind: 'hand'; readonly place: number } | { readonly kind: 'board'; readonly lane: number };

/** A lane the player may press next, and the move it makes: a play, a move to an empty lane, or two cards changing places. */
export type LaneTarget = { readonly code: number; readonly kind: 'play' | 'move' | 'swap' };

/**
 * The player's lanes lit for what they chose, each with its move: only moves
 * the contract's `allowed` gave (`moves`), never worked out here.
 */
export function laneTargets(moves: readonly Move[], chosen: Chosen | null, myLanes: readonly unknown[]): ReadonlyMap<number, LaneTarget> {
  const targets = new Map<number, LaneTarget>();
  if (chosen === null) return targets;
  for (const move of moves) {
    if (chosen.kind === 'hand' && move.type === 'play' && move.hand === chosen.place) targets.set(move.lane, { code: move.code, kind: 'play' });
    if (chosen.kind === 'board' && move.type === 'shift' && move.from === chosen.lane) {
      targets.set(move.to, { code: move.code, kind: myLanes[move.to] === null ? 'move' : 'swap' });
    }
  }
  return targets;
}

/** The hand places and the board lanes the player may choose: each has at least one move `allowed` gave. */
export function choosable(moves: readonly Move[]): { readonly hand: ReadonlySet<number>; readonly board: ReadonlySet<number> } {
  const hand = new Set<number>();
  const board = new Set<number>();
  for (const move of moves) {
    if (move.type === 'play') hand.add(move.hand);
    if (move.type === 'shift') board.add(move.from);
  }
  return { hand, board };
}

/** A finished battle's result, in one short sentence. */
export function resultWords(result: BattleResult, locale: Locale): string {
  if (result === 'won') return t('duel.result.won', locale);
  return result === 'lost' ? t('duel.result.lost', locale) : t('duel.result.draw', locale);
}

/** The name of the card that stands, or last stood, in `lane` on `side` of `board`. */
function laneName(board: Board, side: Side, lane: number, locale: Locale): string {
  const standing = board[side].lanes[lane];
  return cardName(standing === null || standing === undefined ? (board[side].last[lane] ?? 0) : standing.kind, locale);
}

const mine = (side: Side) => side === 'player';

/** One plain sentence, or two or three short ones, for `step`, read against the board just before it. */
export function stepWords(step: Step, before: Board, locale: Locale): string {
  switch (step.type) {
    case 'turn': {
      const values = { turn: String(step.turn), glow: String(step.glow) };
      return mine(step.side) ? t('duel.step.turnMine', locale, values) : t('duel.step.turnTheirs', locale, values);
    }
    case 'pay': {
      const values = { paid: String(step.paid), light: String(step.light) };
      return mine(step.side) ? t('duel.step.payMine', locale, values) : t('duel.step.payTheirs', locale, values);
    }
    case 'play': {
      const values = { card: cardName(step.kind, locale), lane: String(step.lane + 1) };
      return mine(step.side) ? t('duel.step.playMine', locale, values) : t('duel.step.playTheirs', locale, values);
    }
    case 'shift': {
      const values = {
        card: laneName(before, step.side, step.from, locale),
        other: laneName(before, step.side, step.to, locale),
        from: String(step.from + 1),
        to: String(step.to + 1),
      };
      if (step.swapped) return mine(step.side) ? t('duel.step.swapMine', locale, values) : t('duel.step.swapTheirs', locale, values);
      return mine(step.side) ? t('duel.step.moveMine', locale, values) : t('duel.step.moveTheirs', locale, values);
    }
    case 'rest':
      return mine(step.side) ? t('duel.step.restMine', locale) : t('duel.step.restTheirs', locale);
    case 'boost': {
      const values = { card: laneName(before, step.side, step.lane, locale), attack: String(step.attack) };
      return mine(step.side) ? t('duel.step.boostMine', locale, values) : t('duel.step.boostTheirs', locale, values);
    }
    case 'mend': {
      const values = { card: laneName(before, step.side, step.lane, locale), health: String(step.health) };
      return mine(step.side) ? t('duel.step.mendMine', locale, values) : t('duel.step.mendTheirs', locale, values);
    }
    case 'clash':
      return clashWords(step, before, locale);
    case 'lantern': {
      const values = {
        card: laneName(before, step.attacker, step.lane, locale),
        damage: String(step.damage),
        light: String(step.light),
      };
      const sentence = step.breakthrough
        ? mine(step.attacker)
          ? t('duel.step.breakthroughMine', locale, values)
          : t('duel.step.breakthroughTheirs', locale, values)
        : mine(step.attacker)
          ? t('duel.step.lanternMine', locale, values)
          : t('duel.step.lanternTheirs', locale, values);
      return step.spark ? `${sentence} ${t('duel.step.spark', locale, { card: values.card })}` : sentence;
    }
    case 'end':
      return `${endReasonWords(step, locale)} ${endResultWords(step, locale)}`;
  }
}

/** Why the battle ended, from the end step: whose lantern went out, who had no card left, or 8 turns each. */
function endReasonWords(end: Extract<Step, { readonly type: 'end' }>, locale: Locale): string {
  const lost = end.result === 'lost';
  if (end.why === 'lantern') return lost ? t('duel.step.outMine', locale) : t('duel.step.outTheirs', locale);
  if (end.why === 'no-cards') return lost ? t('duel.step.noCardsMine', locale) : t('duel.step.noCardsTheirs', locale);
  return t('duel.step.turnsDone', locale);
}

function endResultWords(step: Extract<Step, { readonly type: 'end' }>, locale: Locale): string {
  const values = { mine: String(step.playerLight), theirs: String(step.computerLight) };
  if (step.result === 'won') return t('duel.step.endWon', locale, values);
  if (step.result === 'lost') return t('duel.step.endLost', locale, values);
  return t('duel.step.endDraw', locale, values);
}

function clashWords(step: Extract<Step, { readonly type: 'clash' }>, before: Board, locale: Locale): string {
  const blockerSide = otherSide(step.attacker);
  const attacker = laneName(before, step.attacker, step.lane, locale);
  const blocker = laneName(before, blockerSide, step.lane, locale);
  // A swift card that fells the other first takes no strike back.
  const attackerStruck = !(step.blockerFirst && step.attackerHealth === 0);
  const blockerStruck = !(step.attackerFirst && step.blockerHealth === 0);
  const strike = () => {
    const values = { attacker, blocker, damage: String(step.toBlocker) };
    const words = mine(step.attacker) ? t('duel.step.strikeMine', locale, values) : t('duel.step.strikeTheirs', locale, values);
    return step.attackerSpark ? `${words} ${t('duel.step.spark', locale, { card: attacker })}` : words;
  };
  const strikeBack = (first: boolean) => {
    const values = { attacker, blocker, damage: String(step.toAttacker) };
    const words = first
      ? mine(blockerSide)
        ? t('duel.step.firstMine', locale, values)
        : t('duel.step.firstTheirs', locale, values)
      : mine(blockerSide)
        ? t('duel.step.strikeBackMine', locale, values)
        : t('duel.step.strikeBackTheirs', locale, values);
    return step.blockerSpark ? `${words} ${t('duel.step.spark', locale, { card: blocker })}` : words;
  };
  const falls = (side: Side, card: string) =>
    mine(side) ? t('duel.step.fallsMine', locale, { card }) : t('duel.step.fallsTheirs', locale, { card });

  const parts: string[] = [];
  if (step.attackerFirst) parts.push(t('duel.step.swift', locale, { card: attacker }));
  if (step.blockerFirst) {
    if (blockerStruck) parts.push(strikeBack(true));
    if (attackerStruck) parts.push(strike());
  } else {
    if (attackerStruck) parts.push(strike());
    if (blockerStruck) parts.push(strikeBack(false));
  }
  if (step.blockerHealth === 0) parts.push(falls(blockerSide, blocker));
  if (step.attackerHealth === 0) parts.push(falls(step.attacker, attacker));
  return parts.join(' ');
}
