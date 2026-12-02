/**
 * Tellop's sign-in and sign-out for a visitor of this app online: Tellop's own paths at this app's door,
 * which Tellop answers, never the app. Each is sent as a form (POST) from the app's own page, by the
 * buttons in `components/ui/tellop-sign-in.jsx`; `lib/data/person.js` says when to draw each. Nothing
 * here reads the server, so a page may use it.
 */

export const SIGN_IN = '/.tellop/door/sign-in';
export const SIGN_OUT = '/.tellop/door/sign-out';
