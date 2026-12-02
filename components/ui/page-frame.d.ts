/**
 * What `page-frame.jsx` takes, for screens written in TypeScript, for only what
 * they use: the page's heading, a line under it, real actions beside it, and
 * the content. Other properties reach its `main` element. It describes the
 * piece and changes nothing in it.
 */

import type { ComponentProps, JSX, ReactNode } from 'react';

import type { Locale } from '../../lib/i18n/index.js';

export declare function PageFrame(
  props: Omit<ComponentProps<'main'>, 'title'> & {
    readonly title: ReactNode;
    readonly description?: ReactNode;
    readonly actions?: ReactNode;
    readonly counts?: ReactNode;
    readonly locale?: Locale;
    readonly children?: ReactNode;
    /** The data attribute Tellop's health probe looks for on the first page. */
    readonly 'data-tellop-app-marker'?: string;
  },
): JSX.Element;
