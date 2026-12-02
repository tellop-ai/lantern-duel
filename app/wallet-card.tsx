'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { connectWallet, freighterStatus, insideTellopPreview, signWithWallet } from '../lib/stellar/freighter.ts';
import type { ConnectResult } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { buildPayment, loadBalances, submitSigned } from '../lib/stellar/horizon.ts';
import { balanceToStroops, explorerTxUrl, formatTestMoney, isAccountAddress } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { amountProblemWords, readAmount } from './amount-text.ts';
import { problemWords } from './stellar-problems.ts';
import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

const VARIAL_SITE = 'https://varialwallet.com/';

type Wallet =
  | { readonly kind: 'checking' }
  | { readonly kind: 'preview' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  | { readonly kind: 'connecting' }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

type Balance =
  | { readonly kind: 'reading' }
  | { readonly kind: 'not-funded' }
  | { readonly kind: 'funded'; readonly testMoney: string }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

type Outcome =
  | { readonly ok: true; readonly hash: string | null; readonly words: string }
  | { readonly ok: false; readonly reason: StellarProblem; readonly hash: string | null };

function afterConnect(answer: ConnectResult): Wallet {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;
}

function testMoneyWords(amount: string, locale: Locale): string {
  const stroops = balanceToStroops(amount);
  const readable = stroops === null ? amount : formatDecimal(formatTestMoney(stroops), locale);
  return t('stellar.testMoney', locale, { amount: readable });
}

function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

function WaitButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  readonly busy: boolean;
  readonly variant?: 'outline';
  readonly onClick?: () => void;
  readonly type?: 'submit';
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="flex flex-col items-start">
      <Button disabled={props.busy} onClick={props.onClick} type={props.type} variant={props.variant}>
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

function OutcomeLine({ outcome, locale }: { readonly outcome: Outcome | null; readonly locale: Locale }) {
  if (outcome === null) return null;
  const link = outcome.hash !== null && !insideTellopPreview() ? explorerTxUrl(outcome.hash) : null;
  return (
    <div className="flex flex-col items-start gap-1">
      {outcome.ok ? (
        <p className="m-0 text-sm" role="status">
          {outcome.words}
        </p>
      ) : (
        <p className="m-0 text-sm text-destructive" role="alert">
          {problemWords(outcome.reason, locale)}
        </p>
      )}
      {link === null ? null : (
        <a className="text-sm underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
    </div>
  );
}

function SendForm(props: {
  readonly locale: Locale;
  readonly address: string;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onSent: () => void;
}) {
  const { locale, address, busy } = props;
  const ids = useId();
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [toProblem, setToProblem] = useState<string | null>(null);
  const [amountProblem, setAmountProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const { wait, run } = useWait();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const destination = to.trim();
    const typed = readAmount(amount, locale);
    const destinationWords = isAccountAddress(destination) ? null : problemWords('invalid-address', locale);
    setToProblem(destinationWords);
    setAmountProblem(typed.ok ? null : amountProblemWords(typed.problem, locale));
    setOutcome(null);
    if (destinationWords !== null || !typed.ok) return;
    const result = await run(async (onStage): Promise<Outcome> => {
      onStage('preparing');
      const built = await buildPayment({ from: address, to: destination, amount: typed.amount });
      if (!built.ok) return { ok: false, reason: built.reason, hash: null };
      onStage('approving');
      const signed = await signWithWallet(built.xdr, address);
      if (!signed.ok) return { ok: false, reason: signed.reason, hash: null };
      onStage('sending');
      const answer = await submitSigned(signed.signedXdr);
      if (answer.ok) return { ok: true, hash: answer.hash, words: t('wallet.sent', locale, { amount: testMoneyWords(typed.amount, locale) }) };
      return { ok: false, reason: answer.reason, hash: answer.reason === 'still-pending' ? (answer.hash ?? null) : null };
    }, props.onBusy);
    setOutcome(result);
    if (result.ok) {
      setAmount('');
      props.onSent();
    }
  };

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={submit}>
      <h3 className="m-0 text-base font-medium">{t('wallet.sendTitle', locale)}</h3>
      <Field data-invalid={toProblem !== null}>
        <FieldLabel htmlFor={`${ids}-to`}>{t('wallet.sendTo', locale)}</FieldLabel>
        <Input
          aria-invalid={toProblem !== null}
          autoCapitalize="characters"
          autoComplete="off"
          disabled={wait !== null}
          id={`${ids}-to`}
          onChange={(event) => setTo(event.target.value)}
          spellCheck={false}
          value={to}
        />
        <FieldDescription>{t('wallet.sendToHint', locale)}</FieldDescription>
        {toProblem === null ? null : <FieldError>{toProblem}</FieldError>}
      </Field>
      <Field data-invalid={amountProblem !== null}>
        <FieldLabel htmlFor={`${ids}-amount`}>{t('wallet.amount', locale)}</FieldLabel>
        <Input
          aria-invalid={amountProblem !== null}
          autoComplete="off"
          disabled={wait !== null}
          id={`${ids}-amount`}
          inputMode="decimal"
          onChange={(event) => setAmount(event.target.value)}
          value={amount}
        />
        {amountProblem === null ? null : <FieldError>{amountProblem}</FieldError>}
      </Field>
      <WaitButton busy={busy} locale={locale} type="submit" wait={wait}>
        {t('wallet.sendAction', locale)}
      </WaitButton>
      <OutcomeLine locale={locale} outcome={outcome} />
    </form>
  );
}

export function WalletCard({ locale }: { readonly locale: Locale }) {
  const [wallet, setWallet] = useState<Wallet>({ kind: 'checking' });
  const [balance, setBalance] = useState<Balance>({ kind: 'reading' });
  const [fundingProblem, setFundingProblem] = useState<StellarProblem | null>(null);
  const [fundingOutcome, setFundingOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const connectWait = useWait();
  const fundingWait = useWait();
  const balanceTurn = useRef(0);

  useEffect(() => {
    if (insideTellopPreview()) {
      setWallet({ kind: 'preview' });
      return undefined;
    }
    let wanted = true;
    void freighterStatus().then((status) => {
      if (wanted) setWallet(status.available ? { kind: 'ready', problem: null } : { kind: 'missing' });
    });
    return () => {
      wanted = false;
    };
  }, []);

  const readBalance = useCallback((address: string, keep: boolean) => {
    balanceTurn.current += 1;
    const turn = balanceTurn.current;
    if (!keep) setBalance({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      if (turn !== balanceTurn.current) return;
      if (!answer.ok) setBalance({ kind: 'problem', reason: answer.reason });
      else setBalance(answer.state === 'funded' ? { kind: 'funded', testMoney: answer.testMoney } : { kind: 'not-funded' });
    });
  }, []);

  const connect = async () => {
    setWallet(wallet.kind === 'wrong-network' ? { ...wallet, busy: true } : { kind: 'connecting' });
    const answer = await connectWait.run((onStage) => {
      onStage('connecting');
      return connectWallet();
    });
    const next = afterConnect(answer);
    setWallet(next);
    if (next.kind === 'connected') readBalance(next.address, false);
  };

  const getTestMoney = async (address: string) => {
    setFundingProblem(null);
    const answer = await fundingWait.run((onStage) => {
      onStage('funding');
      return fundWithTestMoney(address);
    }, setBusy);
    setFundingProblem(answer.ok ? null : answer.reason);
    if (!answer.ok) return;
    if (answer.state === 'funded') setFundingOutcome({ ok: true, hash: answer.hash, words: t('wallet.funded', locale) });
    readBalance(address, true);
  };

  return (
    <Card data-stellar-wallet-panel="">
      <CardHeader>
        <CardTitle>{t('wallet.title', locale)}</CardTitle>
        <CardDescription>{t('wallet.introStart', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {wallet.kind === 'checking' ? (
          <p className="m-0 text-muted-foreground" role="status">
            {t('wallet.checking', locale)}
          </p>
        ) : null}

        {wallet.kind === 'preview' ? <p className="m-0">{problemWords('open-in-browser', locale)}</p> : null}

        {wallet.kind === 'missing' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0">{problemWords('wallet-missing', locale)}</p>
            <div className="flex flex-wrap items-center gap-4">
              <Button disabled>{t('wallet.connect', locale)}</Button>
              <a className="text-sm underline underline-offset-4" href={VARIAL_SITE} rel="noopener noreferrer" target="_blank">
                {t('wallet.getFreighter', locale)}
              </a>
            </div>
          </div>
        ) : null}

        {wallet.kind === 'ready' || wallet.kind === 'connecting' ? (
          <div className="flex flex-col items-start gap-3">
            {wallet.kind === 'ready' && wallet.problem !== null ? (
              <p className="m-0 text-sm text-destructive" role="alert">
                {problemWords(wallet.problem, locale)}
              </p>
            ) : null}
            <WaitButton busy={wallet.kind === 'connecting'} locale={locale} onClick={connect} wait={connectWait.wait}>
              {t('wallet.connect', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'wrong-network' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0 text-sm" title={wallet.address}>
              {t('wallet.address', locale)}: {shortAddress(wallet.address)}
            </p>
            <p className="m-0" role="alert">
              {t('wallet.wrongNetwork', locale)}
            </p>
            <WaitButton busy={wallet.busy} locale={locale} onClick={connect} variant="outline" wait={connectWait.wait}>
              {t('wallet.checkAgain', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'connected' ? (
          <>
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
              <dt className="text-muted-foreground">{t('wallet.address', locale)}</dt>
              <dd className="m-0" title={wallet.address}>
                {shortAddress(wallet.address)}
              </dd>
              <dt className="text-muted-foreground">{t('wallet.balance', locale)}</dt>
              <dd className="m-0">
                {balance.kind === 'funded' ? testMoneyWords(balance.testMoney, locale) : null}
                {balance.kind === 'not-funded' ? testMoneyWords('0', locale) : null}
                {balance.kind === 'reading' ? (
                  <span className="text-muted-foreground" role="status">
                    {t('wallet.balanceReading', locale)}
                  </span>
                ) : null}
              </dd>
            </dl>

            <OutcomeLine locale={locale} outcome={fundingOutcome} />

            {balance.kind === 'not-funded' ? (
              <div className="flex flex-col items-start gap-3">
                {fundingProblem === null ? null : (
                  <p className="m-0 text-sm text-destructive" role="alert">
                    {problemWords(fundingProblem, locale)}
                  </p>
                )}
                <WaitButton busy={busy} locale={locale} onClick={() => void getTestMoney(wallet.address)} wait={fundingWait.wait}>
                  {t('wallet.getTestMoney', locale)}
                </WaitButton>
              </div>
            ) : null}

            {balance.kind === 'problem' ? (
              <div className="flex flex-col items-start gap-3">
                <p className="m-0 text-sm text-destructive" role="alert">
                  {problemWords(balance.reason, locale)}
                </p>
                <Button onClick={() => readBalance(wallet.address, false)} variant="outline">
                  {t('wallet.tryAgain', locale)}
                </Button>
              </div>
            ) : null}

            {balance.kind === 'funded' ? (
              <SendForm
                address={wallet.address}
                busy={busy}
                locale={locale}
                onBusy={setBusy}
                onSent={() => readBalance(wallet.address, true)}
              />
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
