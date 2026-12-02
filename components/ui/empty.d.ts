/**
 * What `empty.jsx` takes, for screens written in TypeScript, for only what they
 * use: each part is a `div` with every property optional. It describes the
 * piece and changes nothing in it.
 */

import type { ComponentProps, JSX } from 'react';

type DivProps = ComponentProps<'div'>;

export declare function Empty(props: DivProps): JSX.Element;
export declare function EmptyHeader(props: DivProps): JSX.Element;
export declare function EmptyMedia(props: DivProps & { readonly variant?: 'default' | 'icon' }): JSX.Element;
export declare function EmptyTitle(props: DivProps): JSX.Element;
export declare function EmptyDescription(props: DivProps): JSX.Element;
export declare function EmptyContent(props: DivProps): JSX.Element;
