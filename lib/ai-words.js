/**
 * The words for an AI failure (`AiProblem` in `lib/ai.js`), for the page.
 *
 * `aiProblemWords({ wordsKey, periodEnd }, locale)` answers the sentence to show. A day limit's words
 * (`ai.dailyLimit`, `ai.personDailyLimit`) gain the time it renews, written by `formatTime` in the clock
 * of the computer this runs on. So call it in the page, after the answer comes, never on the server:
 * there it would be the server's clock, not the visitor's. Online the server says the words without the
 * time, which stays true. Every other failure answers `t(wordsKey, locale)`.
 */

import { formatTime } from './format.js';
import { getLocale, MESSAGES, t } from './i18n/index.js';

/** For each day limit's words, the same words with the time it renews (`{time}`). */
const WITH_TIME = Object.freeze({
  'ai.dailyLimit': 'ai.dailyLimitAt',
  'ai.personDailyLimit': 'ai.personDailyLimitAt',
});

/**
 * Turkish says "at a time" with the ending of the last number read aloud: 03:00’te (üç), 06:00’da (altı),
 * 05:30’da (otuz), 05:45’te (beş). By the last digit when it is not 0 (bir, iki, üç ... dokuz), else by
 * the tens (sıfır, on, yirmi, otuz, kırk, elli).
 */
const TR_BY_DIGIT = Object.freeze(['', 'de', 'de', 'te', 'te', 'te', 'da', 'de', 'de', 'da']);
const TR_BY_TENS = Object.freeze(['da', 'da', 'de', 'da', 'ta', 'de']);

/** The Turkish ending for a time: its minutes are read last, or its hour when the minutes are 0. */
function turkishAt(date) {
  const read = date.getMinutes() === 0 ? date.getHours() : date.getMinutes();
  return read % 10 === 0 ? TR_BY_TENS[read / 10] : TR_BY_DIGIT[read % 10];
}

/** Online (workerd) the server's clock is UTC, never the visitor's, as `lib/i18n/language.browser.js` tells it. */
const onlineServer = () => globalThis.navigator?.userAgent === 'Cloudflare-Workers';

/** The sentence for an AI failure. `periodEnd` is seconds since 1970, as `AiProblem` has it. */
export function aiProblemWords(problem, locale = getLocale()) {
  const key = typeof problem?.wordsKey === 'string' ? problem.wordsKey : 'ai.unavailable';
  const end = problem?.periodEnd;
  if (!Object.hasOwn(WITH_TIME, key) || !Number.isSafeInteger(end) || end <= 0 || onlineServer()) return t(key, locale);
  // A language file with its own untimed words but not the timed ones keeps its own words, untimed, rather than
  // mixing in English; one with neither shows the English words, timed.
  const words = Object.hasOwn(MESSAGES, locale) ? MESSAGES[locale] : MESSAGES.en;
  const timedIn = !Object.hasOwn(MESSAGES, locale) ? 'en' : Object.hasOwn(words, WITH_TIME[key]) ? locale : Object.hasOwn(words, key) ? undefined : 'en';
  if (timedIn === undefined) return t(key, locale);
  const at = new Date(end * 1000);
  if (!Number.isFinite(at.getTime())) return t(key, locale);
  const time = formatTime(at, timedIn);
  return t(WITH_TIME[key], timedIn, { time: timedIn === 'tr' ? `${time}’${turkishAt(at)}` : time });
}
