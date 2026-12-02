/**
 * What `tabs.jsx` takes, for screens written in TypeScript, for only what they
 * use: Base UI's tabs, with the value of the open tab held by the screen. It
 * describes the piece and changes nothing in it.
 */

import type { ComponentProps, JSX, ReactNode } from 'react';

type DivProps = Omit<ComponentProps<'div'>, 'onChange' | 'defaultValue'>;

export declare function Tabs(
  props: DivProps & {
    readonly value?: string;
    readonly defaultValue?: string;
    /** Base UI: called with the newly opened tab's value. */
    readonly onValueChange?: (value: string) => void;
    readonly orientation?: 'horizontal' | 'vertical';
    readonly children?: ReactNode;
  },
): JSX.Element;
export declare function TabsList(props: DivProps & { readonly variant?: 'default' | 'line' }): JSX.Element;
export declare function TabsTrigger(props: Omit<ComponentProps<'button'>, 'value'> & { readonly value: string }): JSX.Element;
export declare function TabsContent(props: DivProps & { readonly value: string; readonly keepMounted?: boolean }): JSX.Element;
