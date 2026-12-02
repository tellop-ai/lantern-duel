/**
 * What `app-menu.jsx` takes, for screens written in TypeScript: the page's own
 * address, so its entry shows as the current one, and the page's language.
 * It describes the piece and changes nothing in it.
 */

import type { JSX } from 'react';

import type { Locale } from '../../lib/i18n/index.js';

export declare function AppMenu(props: {
  readonly pages?: readonly { readonly href: string; readonly wordsKey: string }[];
  readonly locale?: Locale;
  readonly currentPath?: string;
  readonly label?: string;
  readonly className?: string;
}): JSX.Element;
