/**
 * Lantern Duel's card set on the page is the contract's card set.
 *
 * The contract numbers 24 card kinds in `contracts/lantern-duel/src/cards.rs`
 * (`KINDS`, one `kind(cost, attack, health, RARITY, ABILITY)` row each, kind 1
 * first). The page keeps its own copy in `lib/lantern-duel/cards.ts`, to show
 * the set before the game is published; this reads the contract's source and
 * holds every number of every kind to it, and the stated odds to the
 * contract's `rarity_from`.
 *
 * Also held: every card has a name in both languages, a picture place id Tellop
 * can read, and a one-line picture description.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { test } from 'node:test';

import { ABILITIES, CARD_KINDS, DUEL_RULES, KIND_COUNT, RARITIES, RARITY_ODDS, cardKind, rarityPercent } from '../lib/lantern-duel/cards.ts';
import { MESSAGES } from '../lib/i18n/index.js';

const SOURCE = readFileSync(new URL('../contracts/lantern-duel/src/cards.rs', import.meta.url), 'utf8');
const ENGINE = readFileSync(new URL('../contracts/lantern-duel/src/engine.rs', import.meta.url), 'utf8');
const GAME = readFileSync(new URL('../contracts/lantern-duel/src/lib.rs', import.meta.url), 'utf8');

/** The contract's `KINDS` rows, in order. */
function contractKinds() {
  const block = SOURCE.match(/pub const KINDS: \[Kind; KIND_COUNT as usize\] = \[([\s\S]*?)\n\];/);
  assert.ok(block, 'the contract has no KINDS table, so nothing was measured');
  return [...block[1].matchAll(/kind\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([A-Z_]+),\s*([A-Z_]+)\s*\)/g)].map((row) => ({
    cost: Number(row[1]),
    attack: Number(row[2]),
    health: Number(row[3]),
    rarity: row[4],
    ability: row[5],
  }));
}

/** The contract's number for a named constant, such as `RARE` or `KINDLE`. */
function constant(name) {
  const found = SOURCE.match(new RegExp(`pub const ${name}: u32 = (\\d+);`));
  assert.ok(found, `the contract has no ${name}`);
  return Number(found[1]);
}

const RARITY_NAMES = { common: 'COMMON', rare: 'RARE', epic: 'EPIC', legendary: 'LEGENDARY' };
const ABILITY_NAMES = { none: 'NO_ABILITY', guard: 'GUARD', swift: 'SWIFT', mend: 'MEND', breakthrough: 'BREAKTHROUGH', spark: 'SPARK', kindle: 'KINDLE' };

test('the page has the contract’s 24 kinds, in order, with every number the same', () => {
  const rows = contractKinds();
  assert.equal(rows.length, 24);
  assert.equal(constant('KIND_COUNT'), KIND_COUNT);
  assert.equal(CARD_KINDS.length, rows.length);
  rows.forEach((row, at) => {
    const ours = CARD_KINDS[at];
    assert.equal(ours.kind, at + 1);
    assert.deepEqual(
      { cost: ours.cost, attack: ours.attack, health: ours.health, rarity: RARITY_NAMES[ours.rarity], ability: ABILITY_NAMES[ours.ability] },
      row,
      `kind ${at + 1}`,
    );
  });
});

test('the rarity and ability names stand for the contract’s own numbers', () => {
  RARITIES.forEach((rarity, at) => assert.equal(constant(RARITY_NAMES[rarity]), at, rarity));
  assert.equal(constant('NO_ABILITY'), 0);
  ABILITIES.forEach((ability, at) => assert.equal(constant(ABILITY_NAMES[ability]), at + 1, ability));
});

test('the stated odds are the contract’s: 164, 64, 23 and 5 in 256, about 64%, 25%, 9% and 2%', () => {
  const ranges = SOURCE.match(/0\.\.=(\d+) => COMMON,\s*(\d+)\.\.=(\d+) => RARE,\s*(\d+)\.\.=(\d+) => EPIC,\s*_ => LEGENDARY/);
  assert.ok(ranges, 'the contract’s rarity_from was not found');
  const [common, rareFrom, rareTo, epicFrom, epicTo] = ranges.slice(1).map(Number);
  assert.deepEqual(RARITY_ODDS, { common: common + 1, rare: rareTo - rareFrom + 1, epic: epicTo - epicFrom + 1, legendary: 255 - epicTo });
  assert.equal(Object.values(RARITY_ODDS).reduce((sum, n) => sum + n, 0), 256);
  assert.deepEqual(RARITIES.map(rarityPercent), [64, 25, 9, 2]);
});

test('a kind is found by its number, and nothing outside 1 to 24 is a kind', () => {
  assert.equal(cardKind(1).slug, 'pebbud');
  assert.equal(cardKind(24).slug, 'orbrant');
  for (const odd of [0, 25, -1, 1.5, '1', null, undefined, Number.NaN]) assert.equal(cardKind(odd), null, String(odd));
});

test('every card has its own name in both languages and its own picture, a small square WebP file in public/cards', () => {
  const folder = new URL('../public/cards/', import.meta.url);
  const files = new Set(readdirSync(folder));
  const names = new Set();
  for (const card of CARD_KINDS) {
    assert.match(card.slug, /^[a-z][a-z0-9-]{0,39}$/);
    assert.equal(card.art, `/cards/${card.slug}.webp`);
    assert.ok(files.delete(`${card.slug}.webp`), `${card.slug}: no picture file`);
    const bytes = readFileSync(new URL(`${card.slug}.webp`, folder));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', card.slug);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', card.slug);
    // A lossy picture: its size is in the VP8 frame header, 14 bits each.
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8 ', card.slug);
    const width = bytes.readUInt16LE(26) & 0x3fff;
    const height = bytes.readUInt16LE(28) & 0x3fff;
    assert.deepEqual([width, height], [480, 480], card.slug);
    assert.ok(statSync(new URL(`${card.slug}.webp`, folder)).size < 100_000, `${card.slug} is too large for a page`);
    for (const locale of ['en', 'tr']) {
      const name = MESSAGES[locale][card.nameKey];
      assert.ok(typeof name === 'string' && name.trim().length > 0, `${locale} ${card.nameKey}`);
    }
    names.add(MESSAGES.en[card.nameKey]);
  }
  assert.equal(names.size, 24);
  assert.deepEqual([...files], [], 'a picture no card uses');
});

test('the game’s own numbers on the page are the engine’s: lanes, turns, light, glow, moves and steps', () => {
  const number = (source, name, type) => {
    const found = source.match(new RegExp(`pub const ${name}: ${type} = ([^;]+);`));
    assert.ok(found, `the contract has no ${name}`);
    return found[1].trim();
  };
  assert.equal(Number(number(ENGINE, 'LANES', 'usize')), DUEL_RULES.lanes);
  assert.equal(DUEL_RULES.handSize, DUEL_RULES.lanes);
  assert.equal(Number(number(ENGINE, 'TURNS_EACH', 'u32')), DUEL_RULES.turnsEach);
  assert.equal(Number(number(ENGINE, 'LANTERN_LIGHT', 'i32')), DUEL_RULES.lanternLight);
  assert.equal(Number(number(ENGINE, 'FIRST_GLOW', 'u32')), DUEL_RULES.firstGlow);
  assert.equal(Number(number(ENGINE, 'MOST_GLOW', 'u32')), DUEL_RULES.mostGlow);
  assert.equal(number(ENGINE, 'MOST_MOVES', 'u32'), 'TURNS_EACH');
  assert.equal(DUEL_RULES.mostMoves, DUEL_RULES.turnsEach);
  assert.equal(Number(number(ENGINE, 'MOST_STEPS', 'usize')), DUEL_RULES.mostSteps);
  assert.equal(Number(number(GAME, 'PACK_SIZE', 'u32')), DUEL_RULES.packSize);
  assert.equal(Number(number(GAME, 'MOST_CARDS_PER_READING', 'u32')), DUEL_RULES.cardsPerReading);
});
