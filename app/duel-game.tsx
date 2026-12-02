'use client';

/**
 * Lantern Duel on the first page: the wallet bar and four tabs, My cards,
 * Shop, Battle and History. `contractId` is the published game's address, or
 * `null` before the app's owner publishes it.
 *
 * The rules this keeps, the same as the kit's wallet panel (`wallet-panel.tsx`):
 *  - As the page loads, the only network reading is the published game's shop
 *    (`shop_info`). Varial is only asked whether it is there. Everything else
 *    waits for a press: the wallet's test XLM, the player's cards and numbers
 *    after Connect; a change on its button; and after a change went through,
 *    one reading again. Nothing is asked on a timer.
 *  - Inside Tellop's preview there is no wallet: the bar says to press "Open in
 *    your browser", and no Stellar Expert link is drawn.
 *  - Before publishing, every screen still shows, the wallet actions rest, and
 *    the Battle tab shows the rules and the example battle.
 *  - A battle waiting for its result when the wallet connects opens the Battle
 *    tab on its board.
 *  - "No wallet", "not connected" and "no test XLM yet" are ordinary states in
 *    words, never console errors. One change runs at a time (`busy`).
 */

import { Gift, Package, Swords, Wallet } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { RARITIES, rarityPercent } from '../lib/lantern-duel/cards.ts';
import { connectWallet, freighterStatus, insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { ConnectResult } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import { buyPack, readCards, readLastBattle, readPackAfter, readPlayer, readShop } from '../lib/stellar/lantern-duel.ts';
import type { BattleRecord, BoardView, ChangeFailure, DuelCard, ExampleBattle, PackRecord, PlayerInfo, ShopInfo } from '../lib/stellar/lantern-duel.ts';
import { explorerAccountUrl, explorerContractUrl } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { BattleTab } from './duel-battle.tsx';
import { CardFace, ExplorerLink, FailureLine } from './duel-parts.tsx';
import { canAffordPack, cardName, nextCardsStart, rarityWords } from './duel-view.ts';
import { problemWords } from './stellar-problems.ts';
import { ChangeButton, shortAddress, testMoneyWords, useWait, walletView } from './duel-wallet.tsx';
import type { BalanceState, WalletState } from './duel-wallet.tsx';

/** Where people get Varial (the wallet once called Freighter): its makers' own site. */
const VARIAL_SITE = 'https://varialwallet.com/';

type ShopState =
  | { readonly kind: 'not-published' }
  | { readonly kind: 'reading' }
  | { readonly kind: 'problem'; readonly reason: StellarProblem }
  | { readonly kind: 'known'; readonly shop: ShopInfo };

type CardsState = {
  readonly list: readonly DuelCard[];
  readonly reading: boolean;
  readonly problem: StellarProblem | null;
};

type HistoryEntry = { readonly id: number; readonly words: string; readonly hash: string | null };

type Opened =
  | { readonly kind: 'pack'; readonly pack: PackRecord; readonly hash: string }
  | { readonly kind: 'unread'; readonly hash: string; readonly before: number };

/** One reading of the shop per game for the whole visit, shared by React's strict-mode second mount. */
const shopReadings = new Map<string, ReturnType<typeof readShop>>();

function shopReading(contractId: string, again: boolean) {
  const known = shopReadings.get(contractId);
  if (known !== undefined && !again) return known;
  const reading = readShop(contractId);
  shopReadings.set(contractId, reading);
  return reading;
}

function afterConnect(answer: ConnectResult): WalletState {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

/** A battle in one line, for History: open, or its recorded result with any prize card. */
function battleLine(battle: BattleRecord, locale: Locale): string {
  const number = String(battle.number);
  if (!battle.finished || battle.result === null) return t('duel.last.open', locale, { number });
  if (battle.result === 'won') {
    return t('duel.last.won', locale, { number, card: cardName(battle.prize, locale), id: String(battle.prizeCard) });
  }
  return battle.result === 'lost' ? t('duel.history.battleLost', locale, { number }) : t('duel.history.battleDraw', locale, { number });
}

export function DuelGame({
  contractId,
  locale,
  example,
}: {
  readonly contractId: string | null;
  readonly locale: Locale;
  /** The example battle the Battle tab shows with no wallet, or `null` when its file could not be read. */
  readonly example: ExampleBattle | null;
}) {
  const [wallet, setWallet] = useState<WalletState>({ kind: 'checking' });
  const [balance, setBalance] = useState<BalanceState>({ kind: 'reading' });
  const [shop, setShop] = useState<ShopState>(contractId === null ? { kind: 'not-published' } : { kind: 'reading' });
  const [player, setPlayer] = useState<PlayerInfo | null>(null);
  // The last battle, for History: `undefined` until read, `null` before the first one.
  const [lastBattle, setLastBattle] = useState<BattleRecord | null | undefined>(undefined);
  const [lastProblem, setLastProblem] = useState<StellarProblem | null>(null);
  const [playerProblem, setPlayerProblem] = useState<StellarProblem | null>(null);
  const [cards, setCards] = useState<CardsState>({ list: [], reading: false, problem: null });
  const [history, setHistory] = useState<readonly HistoryEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('cards');
  const [outsidePreview, setOutsidePreview] = useState(false);
  const [fundingProblem, setFundingProblem] = useState<StellarProblem | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [buyFailure, setBuyFailure] = useState<ChangeFailure | null>(null);
  const [rereading, setRereading] = useState(false);
  // The player's packs and battles as this visit's own changes left them: a floor under `player`, which
  // catches up only when its re-reading lands, so the next press counts from the right number.
  const [floors, setFloors] = useState({ packs: 0, battles: 0 });
  const connectWait = useWait();
  const fundingWait = useWait();
  const buyWait = useWait();
  const turns = useRef({ balance: 0, player: 0, cards: 0, history: 0, last: 0 });

  useEffect(() => {
    if (insideTellopPreview()) {
      setWallet({ kind: 'preview' });
      return undefined;
    }
    setOutsidePreview(true);
    if (contractId === null) return undefined;
    let wanted = true;
    void freighterStatus().then((status) => {
      if (wanted) setWallet(status.available ? { kind: 'ready', problem: null } : { kind: 'missing' });
    });
    return () => {
      wanted = false;
    };
  }, [contractId]);

  const loadShop = useCallback(
    (again: boolean) => {
      if (contractId === null) return () => undefined;
      let wanted = true;
      if (again) setShop({ kind: 'reading' });
      void shopReading(contractId, again).then((answer) => {
        if (wanted) setShop(answer.ok ? { kind: 'known', shop: answer.shop } : { kind: 'problem', reason: answer.reason });
      });
      return () => {
        wanted = false;
      };
    },
    [contractId],
  );

  useEffect(() => loadShop(false), [loadShop]);

  const readBalance = useCallback((address: string, keep: boolean) => {
    turns.current.balance += 1;
    const turn = turns.current.balance;
    if (!keep) setBalance({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      if (turn !== turns.current.balance) return;
      if (!answer.ok) setBalance({ kind: 'problem', reason: answer.reason });
      else setBalance(answer.state === 'funded' ? { kind: 'funded', testMoney: answer.testMoney } : { kind: 'not-funded' });
    });
  }, []);

  /** Reads the player's numbers, their last battle and the first 25 of their cards; `opening` after Connect. */
  const readGame = useCallback(
    (address: string, opening = false) => {
      if (contractId === null) return;
      turns.current.player += 1;
      turns.current.cards += 1;
      turns.current.last += 1;
      const playerTurn = turns.current.player;
      const cardsTurn = turns.current.cards;
      const lastTurn = turns.current.last;
      setPlayerProblem(null);
      setCards((now) => ({ ...now, reading: true, problem: null }));
      void readPlayer(contractId, address).then((answer) => {
        if (playerTurn !== turns.current.player) return;
        if (answer.ok) {
          setPlayer(answer.player);
          if (opening && answer.player.battleOpen) setTab('battle');
        } else setPlayerProblem(answer.reason);
      });
      void readLastBattle(contractId, address).then((answer) => {
        if (lastTurn !== turns.current.last) return;
        setLastBattle(answer.ok ? answer.battle : undefined);
        setLastProblem(answer.ok ? null : answer.reason);
      });
      void readCards(contractId, address, 0).then((answer) => {
        if (cardsTurn !== turns.current.cards) return;
        setCards(answer.ok ? { list: answer.cards, reading: false, problem: null } : { list: [], reading: false, problem: answer.reason });
      });
    },
    [contractId],
  );

  const readMoreCards = (address: string, start: number) => {
    if (contractId === null) return;
    turns.current.cards += 1;
    const turn = turns.current.cards;
    setCards((now) => ({ ...now, reading: true, problem: null }));
    void readCards(contractId, address, start).then((answer) => {
      if (turn !== turns.current.cards) return;
      setCards((now) =>
        answer.ok ? { list: [...now.list.slice(0, start), ...answer.cards], reading: false, problem: null } : { ...now, reading: false, problem: answer.reason },
      );
    });
  };

  const remember = (words: string, hash: string | null) => {
    turns.current.history += 1;
    const id = turns.current.history;
    setHistory((now) => [{ id, words, hash }, ...now]);
  };

  const connect = async () => {
    const wrongNetwork = wallet.kind === 'wrong-network';
    setWallet(wrongNetwork ? { ...wallet, busy: true } : { kind: 'connecting' });
    const answer = await connectWait.run((onStage) => {
      onStage('connecting');
      return connectWallet();
    });
    const next = afterConnect(answer);
    setWallet(next);
    if (next.kind === 'connected') {
      readBalance(next.address, false);
      readGame(next.address, true);
    }
  };

  const getTestMoney = async (address: string) => {
    setFundingProblem(null);
    const answer = await fundingWait.run((onStage) => {
      onStage('funding');
      return fundWithTestMoney(address);
    }, setBusy);
    setFundingProblem(answer.ok ? null : answer.reason);
    if (!answer.ok) return;
    if (answer.state === 'funded') remember(t('duel.history.testMoney', locale), answer.hash);
    readBalance(address, true);
  };

  /** After a change went through: the wallet's test XLM and the player's game, read once again. */
  const changed = (address: string) => {
    readBalance(address, true);
    readGame(address);
  };

  const view = walletView(wallet, balance);
  const address = view.kind === 'wallet' ? view.address : null;
  const funded = view.kind === 'wallet' && view.balance.kind === 'funded';
  const testMoney = view.kind === 'wallet' && view.balance.kind === 'funded' ? view.balance.testMoney : view.kind === 'wallet' && view.balance.kind === 'not-funded' ? '0' : null;

  const buy = async () => {
    if (busy || contractId === null || address === null || player === null) return;
    setBuyFailure(null);
    setOpened(null);
    const before = Math.max(player.packs, floors.packs);
    const answer = await buyWait.run((onStage) => buyPack(contractId, address, before, onStage), setBusy);
    if (!answer.ok) {
      setBuyFailure(answer);
      if (answer.reason === 'still-pending') remember(t('duel.history.stillGoing', locale), answer.hash);
      return;
    }
    setFloors((now) => ({ ...now, packs: Math.max(now.packs, before + 1) }));
    if (answer.after.ok) {
      setOpened({ kind: 'pack', pack: answer.after.value, hash: answer.hash });
      remember(t('duel.history.pack', locale, { number: String(answer.after.value.number) }), answer.hash);
    } else {
      setOpened({ kind: 'unread', hash: answer.hash, before });
      remember(t('duel.history.packUnread', locale), answer.hash);
    }
    changed(address);
  };

  const readPackAgain = async (unread: Extract<Opened, { readonly kind: 'unread' }>) => {
    if (contractId === null || address === null) return;
    setRereading(true);
    const answer = await readPackAfter(contractId, address, unread.before);
    setRereading(false);
    if (answer.ok) setOpened({ kind: 'pack', pack: answer.value, hash: unread.hash });
  };

  const onStarted = (hash: string, battlesBefore: number, view: BoardView | null) => {
    setFloors((now) => ({ ...now, battles: Math.max(now.battles, battlesBefore + 1) }));
    if (view === null) remember(t('duel.history.startedUnread', locale), hash);
    else remember(t('duel.history.started', locale, { number: String(view.number) }), hash);
    if (address !== null) changed(address);
  };

  const onRecorded = (hash: string, record: BattleRecord | null) => {
    remember(record === null ? t('duel.history.recordedUnread', locale) : battleLine(record, locale), hash);
    if (address !== null) changed(address);
  };

  const stillGoing = buyFailure?.reason === 'still-pending';
  const price = shop.kind === 'known' ? shop.shop.packPrice : null;
  const affordable = price !== null && testMoney !== null && canAffordPack(testMoney, price);
  const canBuy = address !== null && player !== null && affordable && !stillGoing;
  const more = player === null ? null : nextCardsStart(cards.list.length, player.cards);
  const contractLink = outsidePreview ? explorerContractUrl(contractId) : null;
  const walletLink = outsidePreview && address !== null ? explorerAccountUrl(address) : null;

  return (
    <div className="flex flex-col gap-6">
      <Card className="duel-glass duel-glow" data-stellar-wallet-panel="">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Wallet aria-hidden="true" className="size-4" />
            {t('duel.wallet.title', locale)}
          </CardTitle>
          <CardDescription>{t('duel.wallet.intro', locale)}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {view.kind === 'preview' ? <p className="m-0">{problemWords('open-in-browser', locale)}</p> : null}

          {view.kind !== 'preview' && contractId === null ? (
            <div className="flex flex-col items-start gap-2">
              <p className="m-0 text-muted-foreground">{t('duel.wallet.waitsForGame', locale)}</p>
              <Button disabled>{t('wallet.connect', locale)}</Button>
            </div>
          ) : null}

          {contractId !== null && view.kind === 'checking' ? (
            <p className="m-0 text-muted-foreground" role="status">
              {t('wallet.checking', locale)}
            </p>
          ) : null}

          {contractId !== null && view.kind === 'no-wallet' ? (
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

          {contractId !== null && view.kind === 'connect' ? (
            <div className="flex flex-col items-start gap-3">
              {view.problem === null ? null : (
                <p className="m-0 text-sm text-destructive" role="alert">
                  {problemWords(view.problem, locale)}
                </p>
              )}
              <ChangeButton busy={view.busy} locale={locale} onClick={() => void connect()} wait={connectWait.wait}>
                {t('wallet.connect', locale)}
              </ChangeButton>
            </div>
          ) : null}

          {contractId !== null && view.kind === 'wrong-network' ? (
            <div className="flex flex-col items-start gap-3">
              <p className="m-0 text-sm" title={view.address}>
                {t('wallet.address', locale)}: {shortAddress(view.address)}
              </p>
              <p className="m-0" role="alert">
                {t('wallet.wrongNetwork', locale)}
              </p>
              <ChangeButton busy={view.busy} locale={locale} onClick={() => void connect()} variant="outline" wait={connectWait.wait}>
                {t('wallet.checkAgain', locale)}
              </ChangeButton>
            </div>
          ) : null}

          {view.kind === 'wallet' ? (
            <>
              <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
                <dt className="text-muted-foreground">{t('wallet.address', locale)}</dt>
                <dd className="m-0" title={view.address}>
                  {shortAddress(view.address)}
                </dd>
                <dt className="text-muted-foreground">{t('wallet.balance', locale)}</dt>
                <dd className="m-0">
                  {testMoney !== null ? testMoneyWords(testMoney, locale) : null}
                  {view.balance.kind === 'reading' ? (
                    <span className="text-muted-foreground" role="status">
                      {t('wallet.balanceReading', locale)}
                    </span>
                  ) : null}
                </dd>
              </dl>
              {view.balance.kind === 'not-funded' ? (
                <div className="flex flex-col items-start gap-3">
                  <p className="m-0 text-sm">{t('duel.wallet.noTestMoney', locale)}</p>
                  {fundingProblem === null ? null : (
                    <p className="m-0 text-sm text-destructive" role="alert">
                      {problemWords(fundingProblem, locale)}
                    </p>
                  )}
                  <ChangeButton busy={busy} locale={locale} onClick={() => void getTestMoney(view.address)} wait={fundingWait.wait}>
                    {t('wallet.getTestMoney', locale)}
                  </ChangeButton>
                </div>
              ) : null}
              {view.balance.kind === 'problem' ? (
                <div className="flex flex-col items-start gap-3">
                  <p className="m-0 text-sm text-destructive" role="alert">
                    {problemWords(view.balance.reason, locale)}
                  </p>
                  <Button onClick={() => readBalance(view.address, false)} variant="outline">
                    {t('duel.tryAgain', locale)}
                  </Button>
                </div>
              ) : null}
              {playerProblem === null ? null : (
                <div className="flex flex-col items-start gap-3">
                  <p className="m-0 text-sm text-destructive" role="alert">
                    {problemWords(playerProblem, locale)}
                  </p>
                  <Button onClick={() => readGame(view.address)} variant="outline">
                    {t('duel.tryAgain', locale)}
                  </Button>
                </div>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>

      <Tabs onValueChange={setTab} value={tab}>
        <TabsList className="duel-tabs">
          <TabsTrigger value="cards">{t('duel.tab.cards', locale)}</TabsTrigger>
          <TabsTrigger value="shop">{t('duel.tab.shop', locale)}</TabsTrigger>
          <TabsTrigger value="battle">{t('duel.tab.battle', locale)}</TabsTrigger>
          <TabsTrigger value="history">{t('duel.tab.history', locale)}</TabsTrigger>
        </TabsList>

        <TabsContent className="duel-tab-panel" keepMounted value="cards">
          {address !== null && (cards.list.length > 0 || (player !== null && player.cards > 0)) ? (
            <div className="flex flex-col gap-4">
              {player === null ? null : (
                <p className="m-0 text-sm text-muted-foreground">
                  {t('duel.myCards.count', locale, { count: String(player.cards) })}
                  {player.cards > cards.list.length ? ` · ${t('duel.myCards.shown', locale, { shown: String(cards.list.length), count: String(player.cards) })}` : null}
                </p>
              )}
              <ul className="duel-grid">
                {cards.list.map((card) => (
                  <li key={card.id}>
                    <CardFace kind={card.kind} locale={locale} number={card.id} />
                  </li>
                ))}
              </ul>
              {cards.problem === null ? null : (
                <p className="m-0 text-sm text-destructive" role="alert">
                  {problemWords(cards.problem, locale)}
                </p>
              )}
              {cards.reading ? (
                <p className="m-0 text-sm text-muted-foreground" role="status">
                  {t('duel.myCards.reading', locale)}
                </p>
              ) : more !== null ? (
                <div>
                  <Button onClick={() => readMoreCards(address, more)} variant="outline">
                    {t('duel.myCards.more', locale)}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : address !== null && cards.reading ? (
            <p className="m-0 text-muted-foreground" role="status">
              {t('duel.myCards.reading', locale)}
            </p>
          ) : (
            <Empty className="duel-glass">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Package aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>{t('duel.myCards.emptyTitle', locale)}</EmptyTitle>
                <EmptyDescription>{t('duel.myCards.emptyText', locale)}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button onClick={() => setTab('shop')} variant="outline">
                  {t('duel.myCards.toShop', locale)}
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </TabsContent>

        <TabsContent className="duel-tab-panel" keepMounted value="shop">
          <div className="flex flex-col gap-4">
            <Card className="duel-glass duel-glow">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gift aria-hidden="true" className="size-4" />
                  {t('duel.shop.title', locale)}
                </CardTitle>
                <CardDescription>{t('duel.shop.intro', locale)}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {shop.kind === 'not-published' ? <p className="m-0">{t('duel.shop.priceNotYet', locale)}</p> : null}
                {shop.kind === 'reading' ? (
                  <p className="m-0 text-muted-foreground" role="status">
                    {t('duel.shop.priceReading', locale)}
                  </p>
                ) : null}
                {shop.kind === 'problem' ? (
                  <div className="flex flex-col items-start gap-3">
                    <p className="m-0 text-sm text-destructive" role="alert">
                      {problemWords(shop.reason, locale)}
                    </p>
                    <Button onClick={() => loadShop(true)} variant="outline">
                      {t('duel.tryAgain', locale)}
                    </Button>
                  </div>
                ) : null}
                {shop.kind === 'known' ? (
                  <div className="flex flex-col gap-1">
                    <p className="m-0 text-lg font-semibold">
                      {t('duel.shop.price', locale, { price: testMoneyWords(String(shop.shop.packPrice), locale) })}
                    </p>
                    <p className="m-0 text-sm text-muted-foreground" title={shop.shop.shopOwner}>
                      {t('duel.shop.paidTo', locale, { owner: shortAddress(shop.shop.shopOwner) })}
                    </p>
                  </div>
                ) : null}

                <div className="flex flex-col items-start gap-2">
                  {contractId !== null && address === null && view.kind !== 'preview' ? (
                    <p className="m-0 text-sm">{t('duel.shop.connectFirst', locale)}</p>
                  ) : null}
                  {address !== null && price !== null && testMoney !== null && !affordable ? (
                    <p className="m-0 text-sm">
                      {t('duel.shop.notEnough', locale, { price: testMoneyWords(String(price), locale), balance: testMoneyWords(testMoney, locale) })}
                    </p>
                  ) : null}
                  <ChangeButton busy={busy || !canBuy} locale={locale} onClick={() => void buy()} wait={buyWait.wait}>
                    {t('duel.shop.buy', locale)}
                  </ChangeButton>
                  <FailureLine failure={buyFailure} locale={locale} />
                </div>
              </CardContent>
            </Card>

            {opened === null ? null : opened.kind === 'pack' ? (
              <Card className="duel-glass">
                <CardHeader>
                  <CardTitle>{t('duel.shop.opened', locale, { number: String(opened.pack.number) })}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <ul className="duel-grid">
                    {opened.pack.cards.map((card) => (
                      <li className="duel-reveal" key={card.id}>
                        <div className="duel-flip">
                          <CardFace kind={card.kind} locale={locale} number={card.id} />
                        </div>
                      </li>
                    ))}
                  </ul>
                  <ExplorerLink hash={opened.hash} locale={locale} />
                </CardContent>
              </Card>
            ) : (
              <Card className="duel-glass">
                <CardContent className="flex flex-col items-start gap-3">
                  <p className="m-0">{t('duel.shop.boughtUnread', locale)}</p>
                  <ExplorerLink hash={opened.hash} locale={locale} />
                  <Button disabled={rereading} onClick={() => void readPackAgain(opened)} variant="outline">
                    {t('duel.readAgain', locale)}
                  </Button>
                </CardContent>
              </Card>
            )}

            <Card className="duel-glass">
              <CardHeader>
                <CardTitle>{t('duel.shop.oddsTitle', locale)}</CardTitle>
                <CardDescription>{t('duel.shop.oddsIntro', locale)}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <ul className="duel-odds">
                  {RARITIES.map((rarity) => (
                    <li data-rarity={rarity} key={rarity}>
                      <span aria-hidden="true" className="duel-odds-mark" />
                      {t('duel.shop.oddsLine', locale, { rarity: rarityWords(rarity, locale), percent: String(rarityPercent(rarity)) })}
                    </li>
                  ))}
                </ul>
                <p className="m-0 text-sm text-muted-foreground">{t('duel.shop.oddsEqual', locale)}</p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent className="duel-tab-panel" keepMounted value="battle">
          <BattleTab
            address={address}
            key={address ?? 'no-wallet'}
            battlesBefore={player === null ? 0 : Math.max(player.battles, floors.battles)}
            busy={busy}
            cards={cards.list}
            contractId={contractId}
            example={example}
            funded={funded}
            locale={locale}
            onBusy={setBusy}
            onRecorded={onRecorded}
            onStarted={onStarted}
            player={player}
          />
        </TabsContent>

        <TabsContent className="duel-tab-panel" keepMounted value="history">
          <div className="flex flex-col gap-4">
            <Card className="duel-glass">
              <CardHeader>
                <CardTitle>{t('duel.history.title', locale)}</CardTitle>
              </CardHeader>
              <CardContent>
                {history.length === 0 ? (
                  <p className="m-0 text-muted-foreground">{t('duel.history.empty', locale)}</p>
                ) : (
                  <ol className="m-0 flex list-none flex-col gap-3 p-0">
                    {history.map((entry) => (
                      <li className="flex flex-col items-start gap-1" key={entry.id}>
                        <span>{entry.words}</span>
                        <ExplorerLink hash={entry.hash} locale={locale} />
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>

            <Card className="duel-glass">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Swords aria-hidden="true" className="size-4" />
                  {t('duel.totals.title', locale)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {player === null ? (
                  <p className="m-0 text-muted-foreground">{t('duel.totals.connectFirst', locale)}</p>
                ) : (
                  <dl className="duel-totals">
                    {[
                      [t('duel.totals.packs', locale), player.packs],
                      [t('duel.totals.battles', locale), player.battles],
                      [t('duel.totals.wins', locale), player.wins],
                      [t('duel.totals.losses', locale), player.losses],
                      [t('duel.totals.draws', locale), player.draws],
                      [t('duel.totals.prizesWon', locale), player.prizesWon],
                      [t('duel.totals.cards', locale), player.cards],
                    ].map(([label, value]) => (
                      <div className="flex flex-col" key={String(label)}>
                        <dt className="text-xs text-muted-foreground">{label}</dt>
                        <dd className="m-0">{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </CardContent>
            </Card>

            <Card className="duel-glass">
              <CardHeader>
                <CardTitle>{t('duel.last.title', locale)}</CardTitle>
              </CardHeader>
              <CardContent>
                {address === null ? (
                  <p className="m-0 text-muted-foreground">{t('duel.totals.connectFirst', locale)}</p>
                ) : lastProblem !== null ? (
                  <p className="m-0 text-sm text-destructive" role="alert">
                    {problemWords(lastProblem, locale)}
                  </p>
                ) : lastBattle === undefined ? (
                  <p className="m-0 text-muted-foreground" role="status">
                    {t('duel.last.reading', locale)}
                  </p>
                ) : (
                  <p className="m-0">{lastBattle === null ? t('duel.last.none', locale) : battleLine(lastBattle, locale)}</p>
                )}
              </CardContent>
            </Card>

            {contractLink === null && walletLink === null ? null : (
              <Card className="duel-glass">
                <CardHeader>
                  <CardTitle>{t('duel.links.title', locale)}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col items-start gap-2">
                  {walletLink === null ? null : (
                    <a className="text-sm underline underline-offset-4" href={walletLink} rel="noopener noreferrer" target="_blank">
                      {t('duel.links.wallet', locale)}
                    </a>
                  )}
                  {contractLink === null ? null : (
                    <a className="text-sm underline underline-offset-4" href={contractLink} rel="noopener noreferrer" target="_blank">
                      {t('duel.links.contract', locale)}
                    </a>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
