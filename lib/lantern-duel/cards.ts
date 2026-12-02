/**
 * Lantern Duel's card set: the 24 card kinds, the same numbers as the game's
 * contract (`contracts/lantern-duel/src/cards.rs`, `KINDS`), with the words and
 * picture each kind has on the page.
 *
 * The contract knows a card kind only as a number from 1 to 24; this file is
 * what that number means to a person. `tests/lantern-duel-cards.test.mjs`
 * reads the contract's own table and holds every number here to it, so the
 * page can show the set before the game is published and never disagree with
 * the contract after.
 *
 * Every word is a message key written out in full (`lib/i18n/locales/`), so
 * Tellop's word checks can see each one. Each card's picture is the app
 * owner's own artwork, a creature in its home (from their Dungeon Runners
 * game), saved as `public/cards/<slug>.webp`: a finished picture, not a place
 * for Tellop to draw (`AGENTS.md` 6b), so no card writes a picture place.
 *
 * Pure data, no network, no clock.
 */

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export type Ability = 'none' | 'guard' | 'swift' | 'mend' | 'breakthrough' | 'spark' | 'kindle';

export type CardKind = {
  /** The contract's number for this kind, 1 to 24. */
  readonly kind: number;
  /** The creature's name in lowercase: its picture is `public/cards/<slug>.webp`. */
  readonly slug: string;
  readonly cost: number;
  readonly attack: number;
  readonly health: number;
  readonly rarity: Rarity;
  readonly ability: Ability;
  /** The message key of the card's name. */
  readonly nameKey: string;
  /** The address of the card's picture, `/cards/<slug>.webp`. */
  readonly art: string;
};

function card(
  kind: number,
  slug: string,
  nameKey: string,
  cost: number,
  attack: number,
  health: number,
  rarity: Rarity,
  ability: Ability,
): CardKind {
  return Object.freeze({ kind, slug, nameKey, cost, attack, health, rarity, ability, art: `/cards/${slug}.webp` });
}

/** The whole set, kind 1 first, exactly as the contract numbers it. */
export const CARD_KINDS: readonly CardKind[] = Object.freeze([
  card(1, 'pebbud', 'duel.cardName.pebbud', 1, 1, 2, 'common', 'none'),
  card(2, 'piprun', 'duel.cardName.piprun', 1, 2, 1, 'common', 'swift'),
  card(3, 'dewdle', 'duel.cardName.dewdle', 1, 2, 2, 'rare', 'spark'),
  card(4, 'flitopal', 'duel.cardName.flitopal', 1, 1, 3, 'epic', 'mend'),
  card(5, 'gripple', 'duel.cardName.gripple', 2, 2, 3, 'common', 'guard'),
  card(6, 'dribbet', 'duel.cardName.dribbet', 2, 3, 2, 'common', 'none'),
  card(7, 'reelure', 'duel.cardName.reelure', 2, 3, 3, 'rare', 'swift'),
  card(8, 'canofold', 'duel.cardName.canofold', 2, 2, 3, 'epic', 'kindle'),
  card(9, 'huskew', 'duel.cardName.huskew', 3, 2, 5, 'common', 'guard'),
  card(10, 'chirrow', 'duel.cardName.chirrow', 3, 4, 3, 'common', 'none'),
  card(11, 'crimpla', 'duel.cardName.crimpla', 3, 4, 3, 'rare', 'swift'),
  card(12, 'knittock', 'duel.cardName.knittock', 3, 3, 4, 'rare', 'spark'),
  card(13, 'mosaweep', 'duel.cardName.mosaweep', 3, 3, 5, 'epic', 'mend'),
  card(14, 'moorok', 'duel.cardName.moorok', 3, 4, 5, 'legendary', 'kindle'),
  card(15, 'kelpet', 'duel.cardName.kelpet', 4, 4, 5, 'common', 'none'),
  card(16, 'porskip', 'duel.cardName.porskip', 4, 5, 4, 'common', 'breakthrough'),
  card(17, 'tendrel', 'duel.cardName.tendrel', 4, 5, 4, 'rare', 'swift'),
  card(18, 'kilnacurl', 'duel.cardName.kilnacurl', 4, 4, 7, 'epic', 'guard'),
  card(19, 'sepuloom', 'duel.cardName.sepuloom', 4, 6, 5, 'legendary', 'breakthrough'),
  card(20, 'velmoss', 'duel.cardName.velmoss', 5, 5, 6, 'common', 'none'),
  card(21, 'snarlimb', 'duel.cardName.snarlimb', 5, 6, 5, 'common', 'breakthrough'),
  card(22, 'velumbre', 'duel.cardName.velumbre', 5, 5, 7, 'rare', 'guard'),
  card(23, 'vanther', 'duel.cardName.vanther', 5, 7, 6, 'epic', 'spark'),
  card(24, 'orbrant', 'duel.cardName.orbrant', 5, 7, 8, 'legendary', 'mend'),
]);

/** How many card kinds there are. */
export const KIND_COUNT = 24;

/** The kind numbered `kind`, or `null` for any number the set does not have. */
export function cardKind(kind: unknown): CardKind | null {
  if (typeof kind !== 'number' || !Number.isInteger(kind) || kind < 1 || kind > KIND_COUNT) return null;
  return CARD_KINDS[kind - 1] ?? null;
}

/** The rarities, from most to least common. */
export const RARITIES: readonly Rarity[] = Object.freeze(['common', 'rare', 'epic', 'legendary']);

/** In 256 draws of one pack card, how many come out of each rarity (the contract's `rarity_from`). */
export const RARITY_ODDS: Readonly<Record<Rarity, number>> = Object.freeze({ common: 164, rare: 64, epic: 23, legendary: 5 });

/** A rarity's chance as a whole percent, the way the shop states it: about 64, 25, 9 and 2. */
export function rarityPercent(rarity: Rarity): number {
  return Math.round((RARITY_ODDS[rarity] * 100) / 256);
}

/** The abilities, in the contract's order (1 Guard to 6 Kindle), for the rules on the card set page. */
export const ABILITIES: readonly Exclude<Ability, 'none'>[] = Object.freeze(['guard', 'swift', 'mend', 'breakthrough', 'spark', 'kindle']);

/** The game's own numbers, the same as the contract's (`contracts/lantern-duel/src/engine.rs`). */
export const DUEL_RULES = Object.freeze({
  /** Cards in a pack. */
  packSize: 5,
  /** Cards a player takes into a battle, in order. */
  handSize: 4,
  /** Lanes on each side of the board. */
  lanes: 4,
  /** The most turns each side takes. */
  turnsEach: 8,
  /** Each lantern's light at the start. */
  lanternLight: 15,
  /** A side's glow on its first turn; one more on each turn after, up to `mostGlow`. */
  firstGlow: 3,
  mostGlow: 5,
  /** The most moves a player makes in one battle. */
  mostMoves: 8,
  /** The most steps a battle's record can have. */
  mostSteps: 290,
  /** The most cards one reading of a player's collection gives. */
  cardsPerReading: 25,
});
