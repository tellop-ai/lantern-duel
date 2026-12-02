'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { balanceToStroops, formatTestMoney } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

/**
 * The game's wallet bar, decided from what it knows: where the page is
 * showing, whether Varial (formerly Freighter) is in this browser, the
 * connected wallet and its network, and its test money. Taken from the kit's
 * fundraiser example (`wallet-view.ts`, `wallet-actions.tsx`), with the
 * fundraiser's parts left out.
 *
 * The rules it keeps:
 *  - Inside Tellop's preview no wallet can run, so the bar only says how to
 *    open the app in a browser, and draws no button to connect.
 *  - A browser without Varial gets words and a resting connect button,
 *    never a button that always refuses.
 *  - A wallet on another network is asked to switch to the test network.
 */

/** The person's wallet, as far as the page has found out. */
export type WalletState =
  /** Not looked yet: the first paint, on the server and in the browser alike. */
  | { readonly kind: 'checking' }
  /** Inside Tellop's preview, where no wallet can run. */
  | { readonly kind: 'preview' }
  /** No Varial in this browser. */
  | { readonly kind: 'missing' }
  /** Varial is here; the person has not connected it on this visit. */
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  /** Waiting for the person to answer Varial. */
  | { readonly kind: 'connecting' }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

/** The connected wallet's test money. */
export type BalanceState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'not-funded' }
  | { readonly kind: 'funded'; readonly testMoney: string }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

export type WalletView =
  | { readonly kind: 'checking' }
  | { readonly kind: 'preview' }
  | { readonly kind: 'no-wallet' }
  | { readonly kind: 'connect'; readonly busy: boolean; readonly problem: StellarProblem | null }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'wallet'; readonly address: string; readonly balance: BalanceState };

/** The one thing the wallet bar shows now. Pure. */
export function walletView(wallet: WalletState, balance: BalanceState): WalletView {
  switch (wallet.kind) {
    case 'checking':
      return { kind: 'checking' };
    case 'preview':
      return { kind: 'preview' };
    case 'missing':
      return { kind: 'no-wallet' };
    case 'ready':
      return { kind: 'connect', busy: false, problem: wallet.problem };
    case 'connecting':
      return { kind: 'connect', busy: true, problem: null };
    case 'wrong-network':
      return { kind: 'wrong-network', address: wallet.address, busy: wallet.busy };
    case 'connected':
      return { kind: 'wallet', address: wallet.address, balance };
  }
}

/** A wallet address shortened for reading: its first and last four characters. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** An amount of test money in words: "12.5 test money", "12,5 test parası". */
export function testMoneyWords(amount: string, locale: Locale): string {
  const stroops = balanceToStroops(amount);
  const readable = stroops === null ? amount : formatDecimal(formatTestMoney(stroops), locale);
  return t('stellar.testMoney', locale, { amount: readable });
}

/**
 * One button's wait (`wallet-wait.ts`): followed while the button is on the
 * page, and ended however its work ends.
 */
export function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

/**
 * A wallet button: its own words at rest; while it works, a working mark and
 * its busy words instead, and under it the lines about Varial. Those sit in
 * a status area that is always there, so a screen reader hears each line once
 * as it arrives, politely, and nothing here takes the focus. The mark is the
 * kit's spinner, hidden from screen readers: the busy words already say it.
 */
export function ChangeButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  /** Whether the button rests, as it does while anything on the page is underway. */
  readonly busy: boolean;
  readonly variant?: 'outline';
  readonly onClick?: () => void;
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="flex flex-col items-start">
      <Button disabled={props.busy} onClick={props.onClick} variant={props.variant}>
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? props.children}
      </Button>
      <div aria-atomic="false" role="status">
        {view.lines.map((line) => (
          <p className="m-0 mt-2 text-sm text-muted-foreground" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
