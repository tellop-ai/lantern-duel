const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

/** A word file's name: a language code and `.json`. `en.json` is imported by index.js itself. */
const WORD_FILE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}\.json$/;

// JSON remains text until index.js parses it, including when it is broken.
module.exports = function languageLoader() {
  const folder = path.dirname(this.resourcePath);
  const file = path.join(folder, 'language.json');
  let text = '';
  this.addDependency(file);
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    // Watching the absent path lets creating it update the browser as well.
    this.addMissingDependency(file);
  }
  // Watching the folder lets a word file added later update the page as well.
  const locales = path.join(folder, 'locales');
  this.addContextDependency(locales);
  const words = [];
  let names = [];
  try {
    names = readdirSync(locales).sort();
  } catch {
    names = [];
  }
  for (const name of names) {
    if (!WORD_FILE.test(name) || name === 'en.json') continue;
    const at = path.join(locales, name);
    this.addDependency(at);
    try {
      words.push([name.slice(0, -'.json'.length), readFileSync(at, 'utf8')]);
    } catch {
      // A folder or an unreadable file under a word file's name carries nothing.
    }
  }
  return `export function readLanguage() { return ${JSON.stringify(text)}; }\nexport function readWords() { return ${JSON.stringify(words)}; }\n`;
};
