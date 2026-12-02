// Every independently opened page belongs here. wordsKey names its real locale
// message; AppMenu translates it at render time. Keep routes and keys current.
export const PAGES = Object.freeze([
  Object.freeze({ href: '/', wordsKey: 'duel.menu.play' }),
  Object.freeze({ href: '/cards', wordsKey: 'duel.menu.cards' }),
]);
