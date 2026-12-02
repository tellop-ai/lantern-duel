
/**
 * The words this app shows, checked.
 *
 * `lib/i18n/` states its rules about itself and this is what holds them: the
 * English and Turkish files carry exactly the same keys, any other language's
 * file may carry some of them and English shows for the rest, and the lookup
 * fills in `{name}`-style placeholders rather than printing them at a person.
 *
 * All are checked against the real tables and the real lookup rather than
 * against a copy written here. A check that carries its own expected words only
 * ever proves that somebody typed the same thing twice.
 */

import assert from 'node:assert/strict';
import process from 'node:process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { createRequire } from 'node:module';

import { DEFAULT_LOCALE, LOCALES, MESSAGES, getLocale, t } from '../lib/i18n/index.js';

const I18N = path.join(import.meta.dirname, '..', 'lib', 'i18n');

test('English and Turkish carry exactly the same keys', () => {
  const en = Object.keys(MESSAGES.en).sort();
  const tr = Object.keys(MESSAGES.tr).sort();
  assert.ok(en.length > 0, 'the English words are missing entirely');
  assert.deepEqual(tr, en);
  for (const [key, value] of Object.entries(MESSAGES.tr)) {
    assert.ok(value.trim().length > 0, `the Turkish words for ${key} are empty`);
  }
});

test('every language carried is a language that exists, with English among them', () => {
  assert.ok(LOCALES.includes(DEFAULT_LOCALE));
  assert.ok(Object.hasOwn(MESSAGES, DEFAULT_LOCALE));
  for (const locale of Object.keys(MESSAGES)) assert.ok(LOCALES.includes(locale), locale);
});

test('the words cannot be changed while the app is running', () => {
  // Frozen where it is declared, so a feature that "just patches one string"
  // fails loudly here instead of quietly changing what everybody reads.
  assert.equal(Object.isFrozen(MESSAGES), true);
  for (const locale of Object.keys(MESSAGES)) assert.equal(Object.isFrozen(MESSAGES[locale]), true, locale);
  assert.equal(Object.isFrozen(LOCALES), true);
  assert.throws(() => {
    MESSAGES.en['app.title'] = 'something else';
  }, TypeError);
});

/**
 * The names a written line asks to be handed, read out of the line itself.
 *
 * A fresh matcher each time: a `/g` one carries its own position, so a shared
 * instance answers differently on its second question.
 */
function valueNamesIn(written) {
  return [...written.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
}

/**
 * Every key whose words ask for a value.
 *
 * Found rather than named, and the words themselves are never written out here:
 * they live in `lib/i18n/locales/` and change as this app grows, so a check that
 * spelled one out would go red the day somebody reworded a heading - which says
 * nothing at all about whether filling a value in still works.
 */
const TAKES_A_VALUE = Object.keys(MESSAGES.en).filter(
  (key) => valueNamesIn(MESSAGES.en[key]).length > 0,
);

/** Both checks below say this first: finding none would prove nothing. */
function assertSomethingTakesAValue() {
  assert.ok(TAKES_A_VALUE.length > 0, 'no line asks for a value, so nothing here was measured');
}

/** Each language this app carries, with the keys its own file has. */
function carriedLines(key) {
  return Object.keys(MESSAGES).filter((locale) => Object.hasOwn(MESSAGES[locale], key));
}

test('a value handed in is filled in, in every language that has the line', () => {
  assertSomethingTakesAValue();
  for (const key of TAKES_A_VALUE) {
    for (const locale of carriedLines(key)) {
      const written = MESSAGES[locale][key];
      const handed = Object.fromEntries(valueNamesIn(MESSAGES.en[key]).map((name) => [name, `<${name}>`]));
      const filled = t(key, locale, handed);
      assert.notEqual(filled, written, `${locale} ${key}`);
      for (const [name, value] of Object.entries(handed)) {
        assert.ok(filled.includes(value), `${locale} ${key}: ${filled}`);
        assert.ok(!filled.includes(`{${name}}`), `${locale} ${key}: ${filled}`);
      }
    }
  }
});

test('a value nobody handed in is left showing rather than blanked', () => {
  assertSomethingTakesAValue();
  for (const key of TAKES_A_VALUE) {
    for (const locale of carriedLines(key)) assert.equal(t(key, locale), MESSAGES[locale][key]);
  }
});

test('a word that is not there answers with its own key', () => {
  // The key is built rather than written into the call: a missing key spelled
  // out here would look like a key this app defines to anything reading the
  // source for the set it uses.
  const absent = ['notes', 'nothingIsFiledUnderThis'].join('.');
  assert.equal(t(absent), absent);
  assert.equal(t(absent, 'tr'), absent);
  // A name every object inherits is not a word either.
  assert.equal(t('constructor'), 'constructor');
  assert.equal(t('toString', 'tr'), 'toString');
});

test('an unknown language falls back to English rather than emptying the page', () => {
  // Codes are Tellop's own, spelled exactly: a near spelling is not one of them.
  for (const unknown of ['klingon', 'pt', 'pt-br', 'zh', 'zh-CN', 'de-DE', 'EN', '', 'constructor']) {
    assert.ok(!LOCALES.includes(unknown), unknown);
    assert.equal(t('app.title', unknown), MESSAGES.en['app.title'], unknown);
  }
});

const file = path.join(I18N, 'language.json');
const original = readFileSync(file);
const chosen = process.env.NEXT_PUBLIC_APP_LANGUAGE;
const apps = [];
after(() => {
  writeFileSync(file, original);
  if (chosen === undefined) delete process.env.NEXT_PUBLIC_APP_LANGUAGE;
  else process.env.NEXT_PUBLIC_APP_LANGUAGE = chosen;
  for (const folder of apps) rmSync(folder, { recursive: true, force: true });
});

test('the project file chooses the language and the default lookup, without environment', () => {
  delete process.env.NEXT_PUBLIC_APP_LANGUAGE;
  writeFileSync(file, '{"language":"tr"}');
  assert.equal(getLocale(), 'tr');
  assert.equal(t('app.title'), MESSAGES.tr['app.title']);
  process.env.NEXT_PUBLIC_APP_LANGUAGE = 'tr';
  writeFileSync(file, '{"language":"en"}');
  assert.equal(getLocale(), 'en');
  assert.equal(t('app.title'), MESSAGES.en['app.title']);
});

test('broken, absent and invalid language files fall back without throwing', () => {
  for (const contents of ['{', '{"language":"klingon"}', '{"language":"pt-br"}', '{"language":"nl"}', 'null', '[]', '"tr"']) {
    writeFileSync(file, contents);
    assert.equal(getLocale(), DEFAULT_LOCALE, contents);
    assert.equal(t('app.title'), MESSAGES.en['app.title']);
  }
  rmSync(file);
  assert.equal(getLocale(), DEFAULT_LOCALE);
  writeFileSync(file, original);
});

/**
 * A small app of its own: this kit's real `lib/i18n` code with only the word
 * files named (from this kit, or written here), so a case can have exactly the
 * files it is about. The import map is the kit's own.
 */
function appWith(words, language = 'en') {
  const root = mkdtempSync(path.join(tmpdir(), 'kit-words-'));
  apps.push(root);
  const kit = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ type: kit.type, imports: kit.imports }));
  const i18n = path.join(root, 'lib', 'i18n');
  mkdirSync(path.join(i18n, 'locales'), { recursive: true });
  for (const name of ['index.js', 'language.node.js', 'language.browser.js', 'language-loader.cjs']) {
    copyFileSync(path.join(I18N, name), path.join(i18n, name));
  }
  copyFileSync(path.join(I18N, 'locales', 'en.json'), path.join(i18n, 'locales', 'en.json'));
  for (const [name, contents] of Object.entries(words)) {
    const at = path.join(i18n, 'locales', name);
    if (contents === null) copyFileSync(path.join(I18N, 'locales', name), at);
    else if (contents === 'folder') mkdirSync(at);
    else writeFileSync(at, contents);
  }
  writeFileSync(path.join(i18n, 'language.json'), JSON.stringify({ language }));
  return { root, i18n, lookup: () => import(pathToFileURL(path.join(i18n, 'index.js')).href) };
}

const SPANISH_TITLE = 'Tu aplicación, en español';

test("an app with only today's two files shows English and Turkish, and nothing else", async () => {
  const app = appWith({ 'tr.json': null }, 'tr');
  const words = await app.lookup();
  assert.deepEqual(Object.keys(words.MESSAGES).sort(), ['en', 'tr']);
  assert.equal(words.getLocale(), 'tr');
  assert.equal(words.t('app.title'), MESSAGES.tr['app.title']);
  assert.equal(words.t('app.title', 'es'), MESSAGES.en['app.title']);
});

test('a partial file shows its own words and English for each word it does not have', async () => {
  const app = appWith({ 'tr.json': null, 'es.json': JSON.stringify({ 'app.title': SPANISH_TITLE }) }, 'es');
  const words = await app.lookup();
  assert.equal(words.getLocale(), 'es');
  assert.equal(words.t('app.title'), SPANISH_TITLE);
  assert.equal(words.t('app.tagline'), MESSAGES.en['app.tagline']);
  assert.equal(words.t('notes.headingFor', 'es', { name: 'Ada' }), MESSAGES.en['notes.headingFor'].replace('{name}', 'Ada'));
});

test('a language the app has no file for is still the page language, in English words', async () => {
  const app = appWith({ 'tr.json': null }, 'ja');
  const words = await app.lookup();
  assert.equal(words.getLocale(), 'ja');
  assert.equal(words.t('app.title'), MESSAGES.en['app.title']);
});

test('a file for a code Tellop does not have is not carried, and naming that code gives English', async () => {
  const app = appWith({ 'nl.json': JSON.stringify({ 'app.title': 'Jouw app' }), 'pt-br.json': JSON.stringify({ 'app.title': 'Seu app' }) }, 'nl');
  const words = await app.lookup();
  assert.deepEqual(Object.keys(words.MESSAGES), ['en']);
  assert.equal(words.getLocale(), 'en');
  assert.equal(words.t('app.title', 'nl'), MESSAGES.en['app.title']);
  assert.equal(words.t('app.title', 'pt-br'), MESSAGES.en['app.title']);
});

test('a broken file, a list, a folder and words that are not text carry nothing of their own', async () => {
  const app = appWith({
    'es.json': '{"app.title": "Tu',
    'fr.json': '["Votre app"]',
    'de.json': 'folder',
    'it.json': JSON.stringify({ 'app.title': 7, 'app.tagline': 'Il tuo punto di partenza' }),
  }, 'it');
  const words = await app.lookup();
  assert.deepEqual(Object.keys(words.MESSAGES).sort(), ['en', 'it']);
  assert.equal(words.t('app.title'), MESSAGES.en['app.title']);
  assert.equal(words.t('app.tagline'), 'Il tuo punto di partenza');
  assert.equal(words.t('app.title', 'es'), MESSAGES.en['app.title']);
});

test('the words a build compiles in are the words Node reads', async () => {
  const app = appWith({ 'tr.json': null, 'zh-Hans.json': JSON.stringify({ 'app.title': '你的应用' }), 'nl.json': '{}' }, 'zh-Hans');
  const watched = { files: [], missing: [], folders: [] };
  const loader = createRequire(import.meta.url)(path.join(app.i18n, 'language-loader.cjs'));
  const compiled = loader.call({
    resourcePath: path.join(app.i18n, 'language.browser.js'),
    addDependency: (at) => watched.files.push(at),
    addMissingDependency: (at) => watched.missing.push(at),
    addContextDependency: (at) => watched.folders.push(at),
  });
  const built = await import(`data:text/javascript,${encodeURIComponent(compiled)}`);
  const read = await import(pathToFileURL(path.join(app.i18n, 'language.node.js')).href);
  assert.deepEqual(built.readWords(), read.readWords());
  assert.equal(built.readLanguage(), read.readLanguage());
  assert.deepEqual(built.readWords().map(([code]) => code), ['nl', 'tr', 'zh-Hans']);
  // A word file added or changed later reaches the page: the folder and every file are watched.
  assert.deepEqual(watched.folders, [path.join(app.i18n, 'locales')]);
  assert.ok(watched.files.includes(path.join(app.i18n, 'locales', 'zh-Hans.json')));
  const words = await app.lookup();
  assert.equal(words.t('app.title'), '你的应用');
});
