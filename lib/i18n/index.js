/**
 * Every word a person reads comes from here.
 *
 * Two rules, and a conformance check in Tellop's own suite enforces both:
 *
 *  1. No sentence is written directly into a component. A string that is not in
 *     `locales/` cannot be translated, and the app ships in Turkish and English
 *     from day one - not "English now, Turkish later".
 *  2. `en.json` and `tr.json` always carry exactly the same keys. A key present
 *     in one and missing from the other is how half an app silently reverts to
 *     the other language.
 *
 * The app may carry any of Tellop's other languages too, each in its own
 * `locales/<code>.json`, whole or in part: a word a file does not have shows in
 * English. Only `en.json` must be there; the others are read from the folder.
 *
 * The project chooses its language in `language.json`. Node reads the files;
 * Next compiles their raw text for the server and browser through the kit loader.
 * Parsing happens here so a damaged file still gives English. Online (workerd)
 * nothing reads the files: a build without the loader throws, never English.
 */

import { readLanguage, readWords } from '#project-language';

import en from './locales/en.json' with { type: 'json' };

/** @typedef {'en' | 'tr' | 'es' | 'fr' | 'de' | 'pt-BR' | 'it' | 'ru' | 'hi' | 'bn' | 'id' | 'ja' | 'ko' | 'zh-Hans'} Locale */

/**
 * Tellop's own languages, spelled exactly as Tellop spells them (a Tellop check
 * holds this list to Tellop's). `pt-BR` and `zh-Hans` are file names too.
 *
 * @type {readonly Locale[]}
 */
export const LOCALES = Object.freeze(['en', 'tr', 'es', 'fr', 'de', 'pt-BR', 'it', 'ru', 'hi', 'bn', 'id', 'ja', 'ko', 'zh-Hans']);

/** @type {Locale} */
export const DEFAULT_LOCALE = 'en';

/**
 * One file's words, or `undefined` when it is not a flat list of words. A value
 * that is not text is left out, so that word shows in English.
 *
 * @param {string} text
 * @returns {Readonly<Record<string, string>> | undefined}
 */
function wordsIn(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  return Object.freeze(Object.fromEntries(Object.entries(parsed).filter(([, word]) => typeof word === 'string')));
}

/** The languages this app carries: English always, and each other file that is one of `LOCALES` and reads as words. */
function carried() {
  /** @type {Partial<Record<Locale, Readonly<Record<string, string>>>>} */
  const tables = { en: Object.freeze(en) };
  for (const [code, text] of readWords()) {
    if (code === DEFAULT_LOCALE || !LOCALES.includes(code) || typeof text !== 'string') continue;
    const words = wordsIn(text);
    if (words !== undefined) tables[code] = words;
  }
  return Object.freeze(tables);
}

/** @type {Readonly<Partial<Record<Locale, Readonly<Record<string, string>>>>>} */
export const MESSAGES = carried();

/**
 * The project's language, or English when nothing valid was chosen. A language
 * the app has no file for is still the page's language; its words show in English.
 *
 * @returns {Locale}
 */
export function getLocale() {
  // Outside the try: online, a build that never compiled the choice in throws here, loudly, never English.
  const text = readLanguage();
  try {
    const chosen = JSON.parse(text).language;
    return LOCALES.includes(chosen) ? chosen : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/**
 * Look up a string, substituting `{name}`-style placeholders.
 *
 * A word the language does not have shows in English. A missing key returns
 * the key itself rather than an empty string: a visible `notes.heading` on
 * screen is a bug somebody fixes, and a blank space is a bug nobody notices.
 *
 * @param {string} key
 * @param {Locale} [locale]
 * @param {Readonly<Record<string, string>>} [values]
 * @returns {string}
 */
export function t(key, locale = getLocale(), values = {}) {
  const table = Object.hasOwn(MESSAGES, locale) ? MESSAGES[locale] : MESSAGES[DEFAULT_LOCALE];
  const template = Object.hasOwn(table, key) ? table[key] : Object.hasOwn(MESSAGES[DEFAULT_LOCALE], key) ? MESSAGES[DEFAULT_LOCALE][key] : undefined;
  if (template === undefined) return key;
  return template.replace(/\{(\w+)\}/g, (whole, name) =>
    Object.hasOwn(values, name) ? values[name] : whole,
  );
}
