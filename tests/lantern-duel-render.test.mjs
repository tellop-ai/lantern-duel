/**
 * Lantern Duel's screens drawn by React itself, on the server, from the real
 * components and the real locale files: the card set page, the game's first
 * paint before and after publishing, and the Battle tab with no wallet, with
 * an open battle mid-way, over, and recorded.
 *
 * Held here: the card set page shows the 24 cards, each with its own picture
 * from `public/cards/` and its name as the picture's words, and no page writes
 * a picture place (the pictures are finished); before publishing the wallet
 * rests and says why; with no wallet the Battle tab shows the rules and the
 * example battle turn by turn, labelled as one; mid-way it offers exactly the
 * moves the contract's answer allows, with glow explained and the cost of
 * each play; over, it offers to record the result; recorded, it shows the
 * prize card; every control is a kit piece; no Stellar Expert link is drawn on
 * a first paint; no bare message key reaches the page; and nothing is written
 * to the console or asked of the network while any of it draws.
 *
 * The `.tsx` and `.jsx` files are turned into plain JavaScript here with
 * Next's own compiler, as `tests/chart.test.mjs` does. Nothing reaches the
 * network.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CONTRACT_ID, captureConsole, installFakeNetwork } from './fixtures/stellar/fake-network.mjs';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const swc = require('next/dist/build/swc/index.js');
await swc.loadBindings();

registerHooks({
  resolve(specifier, context, nextResolve) {
    // `@/` is the app's own folder; the kit's pieces are `.jsx`, its plain modules `.js`.
    if (specifier.startsWith('@/')) {
      for (const ending of ['.jsx', '.js', '/index.js']) {
        const candidate = new URL(`${specifier.slice(2)}${ending}`, root);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const typed = url.endsWith('.tsx');
    if (!typed && !url.endsWith('.jsx')) return nextLoad(url, context);
    const { code } = swc.transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      filename: fileURLToPath(url),
      jsc: {
        parser: typed ? { syntax: 'typescript', tsx: true } : { syntax: 'ecmascript', jsx: true },
        transform: { react: { runtime: 'automatic' } },
        target: 'es2022',
        // The first page imports its example battle as JSON, with the attribute Node needs.
        experimental: { keepImportAttributes: true },
      },
      module: { type: 'es6' },
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { default: CardsPage } = await import('../app/cards/page.tsx');
const { DuelGame } = await import('../app/duel-game.tsx');
const { BattleTab } = await import('../app/duel-battle.tsx');
const { MESSAGES, t } = await import('../lib/i18n/index.js');
const { CARD_KINDS } = await import('../lib/lantern-duel/cards.ts');
const { boardFromAnswer, exampleFromFile } = await import('../lib/stellar/lantern-duel.ts');
const { costWords } = await import('../app/duel-view.ts');

const EXAMPLE = exampleFromFile(JSON.parse(readFileSync(new URL('../lib/lantern-duel/example-battle.json', import.meta.url), 'utf8')));
const BATTLES = JSON.parse(readFileSync(new URL('./fixtures/lantern-duel/battles.json', import.meta.url), 'utf8'));
const WALLET_ADDRESS = 'GAAQEAYEAUDAOCAJBIFQYDIOB4IBCEQTCQKRMFYYDENBWHA5DYPSABCD';

/** Draws `element` with the network and the console watched: neither may be touched. */
function draw(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return renderToString(element);
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual(quiet.seen, [], 'something was written to the console');
    assert.deepEqual(network.requests, [], 'the network was asked something');
  }
}

/** HTML text with its tags and entities taken out, for looking for words. */
function text(html) {
  return html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
}

/** Message keys that reached the page as they are, because no word was found for them. */
function bareKeys(html) {
  const keys = Object.keys(MESSAGES.en);
  return keys.filter((key) => html.includes(key));
}

/** Every `<button>` on the page is the kit's (it carries `data-slot`). */
function plainButtons(html) {
  return [...html.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]).filter((tag) => !/data-slot=/.test(tag));
}

test('the card set page shows the 24 cards, each with its own picture and its name as the picture\u2019s words, and no picture place', () => {
  // The page draws in the project's own language (`lib/i18n/language.json`), English here.
  {
    const html = draw(createElement(CardsPage));
    const pictures = [...html.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]);
    assert.equal(pictures.length, 24);
    assert.deepEqual(pictures.map((tag) => tag.match(/src="([^"]+)"/)?.[1]), CARD_KINDS.map((card) => `/cards/${card.slug}.webp`));
    for (const [at, tag] of pictures.entries()) {
      assert.ok(existsSync(new URL(`../public${CARD_KINDS[at].art}`, import.meta.url)), CARD_KINDS[at].art);
      assert.match(tag, new RegExp(`alt="${t(CARD_KINDS[at].nameKey, 'en')}"`));
      assert.doesNotMatch(tag, /data-tellop-/);
    }
    assert.ok(!html.includes('data-tellop-picture'));
    assert.deepEqual(bareKeys(html), []);
    assert.deepEqual(plainButtons(html), []);
  }
  const words = text(draw(createElement(CardsPage)));
  for (const key of ['duel.set.title', 'duel.rules.glow', 'duel.abilityRule.kindle', 'duel.cardName.orbrant']) {
    assert.ok(words.includes(text(t(key, 'en'))), key);
  }
  assert.ok(words.includes('about 64%') && words.includes('about 2%'), 'the odds are stated');
});

test('before publishing, the game draws whole, writes no picture place, and its wallet rests and says why', () => {
  for (const locale of ['en', 'tr']) {
    const html = draw(createElement(DuelGame, { contractId: null, locale, example: EXAMPLE }));
    const words = text(html);
    assert.ok(!html.includes('data-tellop-picture'), 'the first page writes no picture place');
    assert.ok(words.includes(text(t('duel.wallet.waitsForGame', locale))));
    assert.ok(/<button[^>]*disabled=""[^>]*>[^<]*<\/button>|<button[^>]*disabled/.test(html), 'Connect rests');
    assert.ok(words.includes(text(t('duel.myCards.emptyTitle', locale))), 'My cards shows its empty state');
    assert.ok(words.includes(text(t('duel.myCards.toShop', locale))));
    for (const tab of ['duel.tab.cards', 'duel.tab.shop', 'duel.tab.battle', 'duel.tab.history']) assert.ok(words.includes(text(t(tab, locale))), tab);
    assert.ok(!html.includes('stellar.expert'), 'no Stellar Expert link on a first paint');
    assert.deepEqual(bareKeys(html), []);
    assert.deepEqual(plainButtons(html), []);
  }
});

test('a published game’s first paint only looks for the wallet, the same on the server as in the browser', () => {
  const html = draw(createElement(DuelGame, { contractId: CONTRACT_ID, locale: 'en', example: EXAMPLE }));
  const words = text(html);
  assert.ok(words.includes(text(t('wallet.checking', 'en'))));
  assert.ok(!words.includes(text(t('duel.wallet.waitsForGame', 'en'))));
  assert.ok(!html.includes('stellar.expert'));
  assert.deepEqual(bareKeys(html), []);
});

/** Every kit button on the page with its words, and whether it rests. */
function buttons(html) {
  return [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map((match) => ({ words: text(match[2]).trim(), resting: /\bdisabled=""/.test(match[1]) }));
}

const NO_CALLBACK = { onBusy() {}, onStarted() {}, onRecorded() {} };

test('with no wallet, the Battle tab shows the rules in a few lines and the example battle from its start, turn by turn', () => {
  for (const locale of ['en', 'tr']) {
    const html = draw(createElement(BattleTab, {
      locale, contractId: null, address: null, funded: false, player: null, cards: [], busy: false, battlesBefore: 0, example: EXAMPLE, ...NO_CALLBACK,
    }));
    const words = text(html);
    for (const key of ['duel.howTo.title', 'duel.howTo.lantern', 'duel.howTo.move', 'duel.howTo.glow', 'duel.howTo.strike', 'duel.howTo.end']) {
      assert.ok(words.includes(text(t(key, locale))), key);
    }
    for (const key of ['duel.battle.example', 'duel.battle.exampleNote', 'duel.example.title', 'duel.example.start']) assert.ok(words.includes(text(t(key, locale))), key);
    // The example's player goes first, so its start has no step yet.
    assert.ok(EXAMPLE.views[0].playerFirst && words.includes(text(t('duel.example.youFirst', locale))));
    assert.equal((html.match(/class="duel-lane"/g) ?? []).length, 8, 'four lanes a side');
    assert.ok(words.includes(text(t('duel.battle.light', locale, { light: '15' }))));
    // Turn by turn: back rests at the start, the next turn is offered; no move is offered to press.
    const pressed = buttons(html);
    assert.deepEqual(pressed.map((button) => button.words), [text(t('duel.example.previous', locale)), text(t('duel.example.next', locale))]);
    assert.deepEqual(pressed.map((button) => button.resting), [true, false]);
    assert.ok(!html.includes('data-tellop-picture'));
    assert.deepEqual(bareKeys(html), []);
    assert.deepEqual(plainButtons(html), []);
  }
});

/** The Battle tab for a connected wallet holding `count` cards, opened on `initial` when given. */
function connectedBattle(count, { initial, battleOpen = false, battles = 0, locale = 'en' } = {}) {
  const player = { packs: 1, battles, wins: 0, losses: 0, draws: 0, cards: count, prizesWon: 0, battleOpen };
  const cards = Array.from({ length: count }, (_, at) => ({ id: at + 1, kind: (at % 24) + 1 }));
  return draw(createElement(BattleTab, {
    locale, contractId: CONTRACT_ID, address: WALLET_ADDRESS, funded: true, player, cards, battlesBefore: battles, busy: false,
    example: EXAMPLE, initial, ...NO_CALLBACK,
  }));
}

/** A fixture battle opened on its board after `at` moves, the last turn's steps shown. */
function opened(battle, at) {
  const view = boardFromAnswer(battle.views[at]);
  return { battle: { view, moves: battle.moves.slice(0, at), from: at === 0 ? 0 : battle.views[at - 1].steps.length } };
}

test('an open battle mid-way shows the answer’s board and offers exactly the moves it allows, with glow and each play’s cost', () => {
  // A turn with 2 cards in hand and a card on the board. The contract's own answers always let every card in hand
  // be played there (no lantern ran that low), so one card's plays are taken out of `allowed`: the page offers
  // only what `allowed` gives, and rests that card's Choose.
  const found = BATTLES.flatMap((battle) => battle.views.slice(1, -1).map((answer, at) => ({ battle, at: at + 1, answer })))
    .find(({ answer }) => answer.my_hand.filter((kind) => kind !== 0).length === 2 && answer.my_lanes.some((lane) => lane !== 0));
  assert.ok(found, 'no fixture turn with 2 cards in hand and one on the board');
  const { battle, at } = found;
  const place = found.answer.my_hand.findIndex((kind) => kind !== 0);
  const allowed = [0, 1, 2, 3].reduce((mask, lane) => mask & ~(2 ** (2 + 4 * place + lane)), found.answer.allowed) >>> 0;
  const view = boardFromAnswer({ ...found.answer, allowed });
  assert.ok(view !== null);
  const initial = { battle: { view, moves: battle.moves.slice(0, at), from: battle.views[at - 1].steps.length } };
  for (const locale of ['en', 'tr']) {
    const html = connectedBattle(6, { initial, battleOpen: true, battles: view.number, locale });
    const words = text(html);
    for (const key of ['duel.turn.glowRule', 'duel.turn.strikeRule', 'duel.turn.howTo']) assert.ok(words.includes(text(t(key, locale))), key);
    assert.ok(words.includes(text(t('duel.turn.title', locale, { turn: String(view.playerTurns + 1) }))));
    assert.ok(words.includes(text(t('duel.turn.glow', locale, { glow: String(view.glow) }))));
    assert.ok(words.includes(text(t('duel.battle.light', locale, { light: String(view.playerLight) }))));
    assert.ok(words.includes(text(t('duel.battle.light', locale, { light: String(view.computerLight) }))));
    // The board is the answer's own: every card standing is named.
    for (const lane of [...view.myLanes, ...view.theirLanes]) {
      if (lane !== null) assert.ok(words.includes(t(`duel.cardName.${['', 'pebbud', 'piprun', 'dewdle', 'flitopal', 'gripple', 'dribbet', 'reelure', 'canofold', 'huskew', 'chirrow', 'crimpla', 'knittock', 'mosaweep', 'moorok', 'kelpet', 'porskip', 'tendrel', 'kilnacurl', 'sepuloom', 'velmoss', 'snarlimb', 'velumbre', 'vanther', 'orbrant'][lane.kind]}`, locale)));
    }
    const pressed = buttons(html);
    const named = (key) => pressed.filter((button) => button.words === text(t(key, locale)));
    const held = view.myHand.filter((kind) => kind !== 0).length;
    const playable = new Set(view.moves.filter((move) => move.type === 'play').map((move) => move.hand));
    const movable = new Set(view.moves.filter((move) => move.type === 'shift').map((move) => move.from));
    assert.equal(named('duel.turn.choose').length, held, 'a Choose button for each card in hand');
    assert.equal(named('duel.turn.choose').filter((button) => !button.resting).length, playable.size, 'only the playable ones may be pressed');
    assert.equal(playable.size, 1);
    assert.equal(named('duel.turn.move').length, movable.size, 'a Move button for each card that may move');
    assert.equal(named('duel.turn.rest').length, 1);
    for (const hand of playable) assert.ok(words.includes(text(costWords(view.myHand[hand], view.glow, locale))), 'the light a play would cost');
    assert.equal(named('duel.result.record').length, 0);
    assert.equal((words.match(new RegExp(text(t('duel.turn.cannotPlay', locale)), 'g')) ?? []).length, held - playable.size);
    // This turn's sentences: the player's last move and the computer's answer.
    assert.equal((html.match(/class="duel-say"/g) ?? []).length, view.steps.length - battle.views[at - 1].steps.length);
    assert.ok(!html.includes('data-tellop-picture'));
    assert.deepEqual(bareKeys(html), []);
    assert.deepEqual(plainButtons(html), []);
  }
});

test('a battle that is over offers to record the result, and no move', () => {
  for (const battle of [BATTLES[0], BATTLES[9], BATTLES[39]]) {
    const at = battle.moves.length;
    const view = boardFromAnswer(battle.views[at]);
    const html = connectedBattle(6, { initial: opened(battle, at), battleOpen: true, battles: view.number });
    const words = text(html);
    const pressed = buttons(html).map((button) => button.words);
    assert.ok(words.includes(text(t('duel.result.title', 'en'))));
    assert.ok(words.includes(text(t({ lost: 'duel.result.lost', won: 'duel.result.won', draw: 'duel.result.draw' }[view.result], 'en'))));
    assert.ok(words.includes(text(t('duel.result.recordNote', 'en'))));
    assert.ok(pressed.includes(text(t('duel.result.record', 'en'))));
    assert.ok(pressed.includes(text(t('duel.result.otherCards', 'en'))));
    for (const key of ['duel.turn.rest', 'duel.turn.choose', 'duel.turn.move']) assert.ok(!pressed.includes(text(t(key, 'en'))), key);
    assert.deepEqual(bareKeys(html), []);
    assert.deepEqual(plainButtons(html), []);
  }
});

test('a recorded win shows its prize card, then Battle again and Pick other cards, with the approvals said plainly', () => {
  const battle = BATTLES[9];
  const at = battle.moves.length;
  const record = {
    number: 1, finished: true, result: 'won', prize: 24, prizeCard: 777, playerFirst: true, moves: battle.moves,
    myCards: [1, 2, 3, 4], myKinds: battle.my_kinds, theirKinds: battle.their_kinds,
  };
  const html = connectedBattle(6, { initial: { ...opened(battle, at), recorded: { kind: 'record', record, hash: 'ab'.repeat(32) } } });
  const words = text(html);
  assert.ok(words.includes(text(t('duel.result.recorded', 'en'))));
  assert.ok(words.includes(text(t('duel.result.prize', 'en'))));
  assert.ok(html.includes('src="/cards/orbrant.webp"'), 'the prize card’s face');
  assert.ok(words.includes(text(t('duel.card.number', 'en', { id: '777' }))));
  const pressed = buttons(html).map((button) => button.words);
  assert.ok(pressed.includes(text(t('duel.result.again', 'en'))));
  assert.ok(pressed.includes(text(t('duel.result.otherCards', 'en'))));
  assert.ok(!pressed.includes(text(t('duel.result.record', 'en'))));
  for (const key of ['duel.battle.approvals', 'duel.battle.unfinishedLoss']) assert.ok(words.includes(text(t(key, 'en'))), key);
  assert.deepEqual(bareKeys(html), []);
  assert.deepEqual(plainButtons(html), []);
});

test('the bare-key and plain-button checks do fire', () => {
  assert.deepEqual(bareKeys('<p>duel.tab.shop</p>'), ['duel.tab.shop']);
  assert.equal(plainButtons('<button type="button">x</button><button data-slot="button">y</button>').length, 1);
});

test('the first page carries Tellop’s marker on its outermost element, the badge and the not-checked line', async () => {
  const { default: Page } = await import('../app/page.tsx');
  const published = existsSync(new URL('../stellar/contracts/lantern-duel.json', import.meta.url));
  const network = installFakeNetwork();
  const quiet = captureConsole();
  let html;
  try {
    html = renderToString(await Page());
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, []);
  assert.deepEqual(network.requests, []);
  assert.match(html, /^<main\b[^>]*data-tellop-app-marker="ok"/);
  const words = text(html);
  for (const key of ['duel.title', 'stellar.testNetwork', 'duel.testMoneyOnly']) assert.ok(words.includes(text(t(key, 'en'))), key);
  assert.equal(words.includes(text(t('duel.notPublished', 'en'))), !published, 'the not-published line follows the record');
  for (const page of ['href="/"', 'href="/cards"']) assert.ok(html.includes(page), page);
  assert.ok(!html.includes('data-tellop-picture'));
  assert.deepEqual(bareKeys(html), []);
  assert.deepEqual(plainButtons(html), []);
});

test('with no battle open, the picker says what the wallet is asked; fewer than 4 cards offer only the way to get more', () => {
  const four = text(connectedBattle(4));
  for (const key of ['duel.battle.approvals', 'duel.battle.unfinishedLoss', 'duel.battle.pickHelp', 'duel.battle.start']) assert.ok(four.includes(text(t(key, 'en'))), key);
  assert.ok(!four.includes(text(t('duel.battle.needFour', 'en'))));
  assert.ok(!four.includes(text(t('duel.battle.exampleNote', 'en'))), 'a connected player sees no example');
  const three = text(connectedBattle(3));
  assert.ok(three.includes(text(t('duel.battle.needFour', 'en'))));
  assert.ok(!three.includes(text(t('duel.battle.pickHelp', 'en'))));
  // A battle open, not read yet: the tab opens onto it rather than the picker.
  const open = text(connectedBattle(6, { battleOpen: true, battles: 2 }));
  assert.ok(open.includes(text(t('duel.battle.opening', 'en'))));
  assert.ok(!open.includes(text(t('duel.battle.pickHelp', 'en'))));
});
