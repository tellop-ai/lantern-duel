import { readdirSync, readFileSync } from 'node:fs';

/** Online (workerd) no file is read while the app runs: there `readFileSync` answers "" with no error, which would
 * show English silently, so this reader throws. A build for online compiles the choice in (next.config.mjs). */
const COMPILED_ONLY = 'language.json is read at build time online: build with the kit loader (next.config.mjs)';

/** A word file's name: a language code and `.json`. `en.json` is imported by index.js itself. */
const WORD_FILE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}\.json$/;

/** Read the single project choice. Missing or unreadable is handled by getLocale. */
export function readLanguage() {
  if (globalThis.navigator?.userAgent === 'Cloudflare-Workers') throw new Error(COMPILED_ONLY);
  try {
    return readFileSync(new URL('./language.json', import.meta.url), 'utf8');
  } catch {
    return '';
  }
}

/** Each word file but English in `locales/`, as `[code, raw text]` pairs in name order. Unreadable ones are left out. */
export function readWords() {
  if (globalThis.navigator?.userAgent === 'Cloudflare-Workers') throw new Error(COMPILED_ONLY);
  let folder;
  let names;
  try {
    // Inside the try: a bundle that drops `import.meta.url` reads no words, like a missing folder.
    folder = new URL('./locales/', import.meta.url);
    names = readdirSync(folder).sort();
  } catch {
    return [];
  }
  const words = [];
  for (const name of names) {
    if (!WORD_FILE.test(name) || name === 'en.json') continue;
    try {
      words.push([name.slice(0, -'.json'.length), readFileSync(new URL(name, folder), 'utf8')]);
    } catch {
      // A folder or an unreadable file under a word file's name carries nothing.
    }
  }
  return words;
}
