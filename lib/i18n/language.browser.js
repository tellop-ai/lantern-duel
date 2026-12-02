// The language loader replaces this text with language.json's raw bytes and the raw text of each word file.
// Keep the empty fallbacks: malformed or missing files must not break compilation.
// Online (workerd) this text runs only when a build skipped the loader: it throws, never English silently.
const COMPILED_ONLY = 'language.json is read at build time online: build with the kit loader (next.config.mjs)';

export function readLanguage() {
  if (globalThis.navigator?.userAgent === 'Cloudflare-Workers') throw new Error(COMPILED_ONLY);
  return '';
}

export function readWords() {
  if (globalThis.navigator?.userAgent === 'Cloudflare-Workers') throw new Error(COMPILED_ONLY);
  return [];
}
