'use client';

/**
 * Lantern Duel's Battle tab: pick 4 cards, start a battle (the wallet's first
 * approval), play it turn by turn, then record the result (the second). The
 * moves in between are readings nobody signs.
 *
 * One engine, the contract's. After each move the page asks `battle_board`
 * for the battle with the moves so far (`lib/stellar/lantern-duel.ts`): the
 * moves offered are only those its `allowed` gives, the board at rest is the
 * answer's own lanes and lights, and the sentences come from its steps. The new
 * steps are shown one after another, the board replayed from them
 * (`lib/lantern-duel/steps.ts`), and then the answer's own board stands.
 *
 * The moves are kept in this browser (`localStorage`, by game, wallet and
 * battle number), so a reload opens the open battle where it was; kept moves
 * the contract refuses start the battle's moves again, with a short line.
 *
 * With no wallet, or before the game is published, the tab shows the rules in
 * a few lines and an example battle the contract's own code played, turn by
 * turn, with its moves chosen.
 */

import { ChevronLeft, ChevronRight, FastForward, Hourglass, MoonStar, Swords } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { DUEL_RULES, cardKind } from '../lib/lantern-duel/cards.ts';
import { browserMoveStore, forgetMoves, readSavedMoves, saveMoves, savedMovesKey } from '../lib/lantern-duel/moves.ts';
import type { Move } from '../lib/lantern-duel/moves.ts';
import { replay, settledBoard } from '../lib/lantern-duel/steps.ts';
import type { Board, BoardCard, Side, Step } from '../lib/lantern-duel/steps.ts';
import { finishBattle, follows, readBoard, readRecordAfter, readStartAfter, startBattle } from '../lib/stellar/lantern-duel.ts';
import type { BattleRecord, BoardView, ChangeFailure, DuelCard, DuelFailure, ExampleBattle, PlayerInfo } from '../lib/stellar/lantern-duel.ts';

import { CardFace, ExplorerLink, FailureLine, LanternLight } from './duel-parts.tsx';
import { MOVES_REFUSED, cardName, choosable, costWords, failureWords, laneTargets, moveWords, resultWords, stepWords, togglePick } from './duel-view.ts';
import type { Chosen } from './duel-view.ts';
import { ChangeButton, useWait } from './duel-wallet.tsx';

/** How long each new step shows before the next one. */
const STEP_MS = 1100;

const UNEXPECTED: DuelFailure = Object.freeze({ ok: false, reason: 'unexpected-answer' });

/* ------------------------------------------------------------------------ */
/* The board                                                                */
/* ------------------------------------------------------------------------ */

type Lanes = readonly (BoardCard | null)[];

/** What the board shows: each side's lanes and light. */
type Shown = { readonly player: Lanes; readonly computer: Lanes; readonly playerLight: number; readonly computerLight: number };

function shownFromView(view: BoardView): Shown {
  return { player: view.myLanes, computer: view.theirLanes, playerLight: view.playerLight, computerLight: view.computerLight };
}

function shownFromBoard(board: Board): Shown {
  return { player: board.player.lanes, computer: board.computer.lanes, playerLight: board.player.light, computerLight: board.computer.light };
}

/** The lanes and sides a step is about, to light them on the board while it shows. */
function stepPlace(step: Step | undefined): { readonly lanes: readonly number[]; readonly sides: readonly Side[] } | null {
  if (step === undefined) return null;
  switch (step.type) {
    case 'play':
    case 'boost':
    case 'mend':
      return { lanes: [step.lane], sides: [step.side] };
    case 'shift':
      return { lanes: [step.from, step.to], sides: [step.side] };
    case 'clash':
      return { lanes: [step.lane], sides: ['player', 'computer'] };
    case 'lantern':
      return { lanes: [step.lane], sides: [step.attacker] };
    default:
      return null;
  }
}

/** A press a lane offers: its words are the mark, so a lit lane is clear without its colour. */
type LanePress = { readonly label: string; readonly onPress: () => void; readonly pressed?: boolean; readonly lit?: boolean };

function BoardRow(props: {
  readonly side: Side;
  readonly lanes: Lanes;
  readonly light: number;
  readonly locale: Locale;
  readonly lit: { readonly lanes: readonly number[]; readonly sides: readonly Side[] } | null;
  readonly presses?: ReadonlyMap<number, LanePress>;
  /** The lane the example's move went to. */
  readonly marked?: number | null;
  readonly handCount?: number;
}) {
  const { side, lanes, light, locale, lit } = props;
  return (
    <div className="flex flex-col gap-2" data-side={side}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="duel-side-name">{side === 'player' ? t('duel.battle.you', locale) : t('duel.battle.computer', locale)}</span>
        {props.handCount === undefined ? null : (
          <span className="text-sm text-muted-foreground">{t('duel.battle.theirHand', locale, { count: String(props.handCount) })}</span>
        )}
        <LanternLight light={light} locale={locale} />
      </div>
      <ol className="duel-lanes">
        {lanes.map((card, lane) => {
          const press = props.presses?.get(lane);
          const marked = props.marked === lane;
          const kind = card === null ? null : cardKind(card.kind);
          return (
            <li
              className="duel-lane"
              data-active={lit !== null && lit.lanes.includes(lane) && lit.sides.includes(side) ? 'yes' : 'no'}
              data-chosen={press?.pressed === true ? 'yes' : 'no'}
              data-empty={card === null ? 'yes' : 'no'}
              data-marked={marked ? 'yes' : 'no'}
              data-target={press?.lit === true ? 'yes' : 'no'}
              key={lane}
            >
              <span className="text-xs text-muted-foreground">{t('duel.battle.lane', locale, { lane: String(lane + 1) })}</span>
              {card === null ? (
                <span className="text-sm text-muted-foreground">{t('duel.battle.emptyLane', locale)}</span>
              ) : (
                <div className="duel-lane-card flex min-w-0 gap-2">
                  {kind === null ? null : <img alt="" className="duel-lane-art" decoding="async" loading="lazy" src={kind.art} />}
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm leading-snug font-semibold break-words">{cardName(card.kind, locale)}</span>
                    <span className="text-xs">
                      {t('duel.card.attack', locale)} {card.attack} · {t('duel.card.health', locale)} {card.health}
                    </span>
                    {card.strikes ? null : (
                      <span className="duel-lane-note">
                        <Hourglass aria-hidden="true" className="size-3" />
                        {t('duel.battle.waits', locale)}
                      </span>
                    )}
                  </div>
                </div>
              )}
              {marked ? (
                <Badge className="duel-lane-mark" variant="outline">
                  <Swords aria-hidden="true" data-icon="inline-start" />
                  {t('duel.battle.yourMoveHere', locale)}
                </Badge>
              ) : null}
              {press === undefined ? null : (
                <Button
                  aria-pressed={press.pressed === true ? true : undefined}
                  className="duel-lane-press"
                  onClick={press.onPress}
                  size="sm"
                  variant={press.lit === true || press.pressed === true ? 'default' : 'outline'}
                >
                  {press.label}
                </Button>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The cards still in the player's hand; with `onChoose`, each one the rules let them play now has a Choose button. */
function HandRow(props: {
  readonly hand: readonly number[];
  readonly glow: number;
  readonly locale: Locale;
  readonly moves?: readonly Move[];
  readonly chosen?: number | null;
  readonly onChoose?: (place: number) => void;
}) {
  const { hand, locale } = props;
  const held = hand.flatMap((kind, place) => (kind === 0 ? [] : [{ kind, place }]));
  return (
    <div className="flex flex-col gap-2">
      <span className="duel-side-name">{t('duel.turn.hand', locale)}</span>
      {held.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">{t('duel.turn.handEmpty', locale)}</p>
      ) : (
        <ul className="duel-hand-row">
          {held.map(({ kind, place }) => {
            const card = cardKind(kind);
            const playable = props.moves !== undefined && choosable(props.moves).hand.has(place);
            const chosen = props.chosen === place;
            return (
              <li className="duel-hand-card" data-chosen={chosen ? 'yes' : 'no'} key={place}>
                {card === null ? null : <img alt="" className="duel-lane-art" decoding="async" loading="lazy" src={card.art} />}
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm leading-snug font-semibold break-words">{cardName(kind, locale)}</span>
                  {card === null ? null : (
                    <span className="text-xs">
                      {t('duel.card.attack', locale)} {card.attack} · {t('duel.card.health', locale)} {card.health}
                    </span>
                  )}
                  {props.onChoose === undefined ? null : (
                    <span className="text-xs text-muted-foreground">{playable ? costWords(kind, props.glow, locale) : t('duel.turn.cannotPlay', locale)}</span>
                  )}
                </div>
                {props.onChoose === undefined ? null : (
                  <Button
                    aria-pressed={chosen}
                    disabled={!playable}
                    onClick={() => props.onChoose?.(place)}
                    size="sm"
                    variant={chosen ? 'default' : 'outline'}
                  >
                    {chosen ? t('duel.turn.chosen', locale) : t('duel.turn.choose', locale)}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The sentences of some steps, each read against the board just before it; the newest one is marked. */
function StepList(props: { readonly steps: readonly Step[]; readonly boards: readonly Board[]; readonly from: number; readonly to: number; readonly locale: Locale }) {
  const { steps, boards, from, to, locale } = props;
  if (to <= from) return null;
  const shown = steps.slice(from, to);
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-semibold text-muted-foreground">{t('duel.turn.whatHappened', locale)}</span>
      <ol aria-live="polite" className="duel-says">
        {shown.map((step, at) => (
          <li className="duel-say" data-latest={from + at === to - 1 ? 'yes' : 'no'} key={from + at}>
            {stepWords(step, boards[from + at], locale)}
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* The example battle                                                       */
/* ------------------------------------------------------------------------ */

/** Where a move put a card: the lane it was played into or moved to. */
function moveLane(move: Move | null): number | null {
  if (move === null || move.type === 'rest') return null;
  return move.type === 'play' ? move.lane : move.to;
}

/** The example battle, turn by turn: the board after each of its moves, the move chosen, and what happened. */
export function ExampleBattleCard({ example, locale }: { readonly example: ExampleBattle; readonly locale: Locale }) {
  const [page, setPage] = useState(0);
  const boards = useMemo(() => replay(example.views[example.views.length - 1].steps), [example]);
  const last = example.moves.length;
  const view = example.views[page];
  const before = page === 0 ? null : example.views[page - 1];
  const move = before === null ? null : (before.moves.find((one) => one.code === example.moves[page - 1]) ?? null);
  const from = before === null ? 0 : before.steps.length;
  return (
    <Card className="duel-glass duel-glow">
      <CardHeader>
        <CardTitle>{t('duel.example.title', locale)}</CardTitle>
        <CardAction>
          <Badge variant="secondary">{t('duel.battle.example', locale)}</Badge>
        </CardAction>
        <CardDescription>{t('duel.battle.exampleNote', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="duel-turn-head">
          <span>{page === 0 ? t('duel.example.start', locale) : t('duel.example.turn', locale, { turn: String(page), of: String(last) })}</span>
        </div>
        {move === null || before === null ? null : <p className="duel-step">{moveWords(move, before.myHand, before.myLanes, locale)}</p>}
        <div aria-label={t('duel.battle.boardLabel', locale)} className="duel-board" role="group">
          <BoardRow handCount={view.theirHand} lanes={view.theirLanes} light={view.computerLight} lit={null} locale={locale} side="computer" />
          <BoardRow lanes={view.myLanes} light={view.playerLight} lit={null} locale={locale} marked={moveLane(move)} side="player" />
        </div>
        <HandRow glow={view.glow} hand={view.myHand} locale={locale} />
        {boards === null ? null : view.steps.length === from ? (
          <p className="m-0 text-sm">{t('duel.example.youFirst', locale)}</p>
        ) : (
          <StepList boards={boards} from={from} locale={locale} steps={view.steps} to={view.steps.length} />
        )}
        <div className="duel-controls">
          <Button disabled={page === 0} onClick={() => setPage(page - 1)} variant="outline">
            <ChevronLeft aria-hidden="true" data-icon="inline-start" />
            {t('duel.example.previous', locale)}
          </Button>
          <Button disabled={page >= last} onClick={() => setPage(page + 1)}>
            {t('duel.example.next', locale)}
            <ChevronRight aria-hidden="true" data-icon="inline-end" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const HOW_TO_KEYS = Object.freeze(['duel.howTo.lantern', 'duel.howTo.move', 'duel.howTo.glow', 'duel.howTo.strike', 'duel.howTo.end']);

function HowToCard({ locale }: { readonly locale: Locale }) {
  return (
    <Card className="duel-glass">
      <CardHeader>
        <CardTitle>{t('duel.howTo.title', locale)}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5">
          {HOW_TO_KEYS.map((key) => (
            <li key={key}>{t(key, locale)}</li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------------ */
/* The tab                                                                  */
/* ------------------------------------------------------------------------ */

/** A battle on the board: the contract's last answer, the moves that led to it, and where this turn's steps start. */
export type LiveBattle = {
  readonly view: BoardView;
  readonly moves: readonly number[];
  /** The steps shown as this turn's: from here to the end of `view.steps`. */
  readonly from: number;
};

/** A recorded result: as read again after it went through, or not readable yet. */
export type Recorded =
  | { readonly kind: 'record'; readonly record: BattleRecord; readonly hash: string }
  | { readonly kind: 'unread'; readonly hash: string; readonly number: number; readonly moves: readonly number[] };

export type BattleTabProps = {
  readonly locale: Locale;
  readonly contractId: string | null;
  /** The connected wallet on the test network, or `null`. */
  readonly address: string | null;
  /** Whether the wallet has test XLM for the network's small fee. */
  readonly funded: boolean;
  readonly player: PlayerInfo | null;
  readonly cards: readonly DuelCard[];
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  /** The player's battles before the next start: the player's own count, or more once this visit's starts went through. */
  readonly battlesBefore: number;
  /** A battle started: for the history, and to read the player again. */
  readonly onStarted: (hash: string, battlesBefore: number, view: BoardView | null) => void;
  /** A result was recorded: for the history, and to read the player and their cards again. */
  readonly onRecorded: (hash: string, record: BattleRecord | null) => void;
  readonly example: ExampleBattle | null;
  /** A battle already read, to open the tab on its board (as a reload does once the board is read). */
  readonly initial?: { readonly battle: LiveBattle; readonly recorded?: Recorded | null };
};

/** Where the steps of the player's last move begin, so a reopened battle shows its last turn's sentences. */
function lastMoveStart(steps: readonly Step[]): number {
  for (let at = steps.length - 1; at >= 0; at -= 1) {
    const step = steps[at];
    if (step.type === 'turn' && step.side === 'player') return at;
  }
  return 0;
}

export function BattleTab(props: BattleTabProps) {
  const { locale, contractId, address, player, busy } = props;
  const startWait = useWait();
  const recordWait = useWait();
  const [picked, setPicked] = useState<readonly number[]>([]);
  const [live, setLive] = useState<LiveBattle | null>(props.initial?.battle ?? null);
  const [at, setAt] = useState(props.initial === undefined ? 0 : props.initial.battle.view.steps.length);
  const [recorded, setRecorded] = useState<Recorded | null>(props.initial?.recorded ?? null);
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [sending, setSending] = useState(false);
  const [moveProblem, setMoveProblem] = useState<DuelFailure | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [startFailure, setStartFailure] = useState<ChangeFailure | null>(null);
  const [recordFailure, setRecordFailure] = useState<ChangeFailure | null>(null);
  const [unreadStart, setUnreadStart] = useState<{ readonly hash: string; readonly before: number; readonly picked: readonly number[] } | null>(null);
  const [opening, setOpening] = useState<'reading' | DuelFailure | null>(null);
  const [rereading, setRereading] = useState(false);
  // Counts presses of Try again on a reopening that failed: each one runs the reopening again.
  const [openTries, setOpenTries] = useState(0);
  // The battle number a reopening was last tried for, so it is tried once (Try again clears it).
  const openedFor = useRef<number | null>(null);

  const boards = useMemo(() => (live === null ? null : replay(live.view.steps)), [live]);
  const animating = live !== null && boards !== null && at < live.view.steps.length;

  useEffect(() => {
    if (!animating) return undefined;
    const timer = setTimeout(() => setAt((now) => now + 1), STEP_MS);
    return () => clearTimeout(timer);
  }, [animating, at]);

  const battleOpen = player?.battleOpen === true;
  const openNumber = player?.battles ?? 0;
  const noBattle = live === null;

  // An open battle found once the player is read opens straight onto its board, with the moves kept in this browser.
  useEffect(() => {
    if (contractId === null || address === null || !battleOpen || !noBattle || openedFor.current === openNumber) return undefined;
    openedFor.current = openNumber;
    let wanted = true;
    const store = browserMoveStore();
    const key = savedMovesKey(contractId, address, openNumber);
    const fits = (view: BoardView, count: number) => view.number === openNumber && !view.finished && view.movesTaken === count;
    let done = false;
    setOpening('reading');
    void (async () => {
      let moves = readSavedMoves(store, key);
      let answer = await readBoard(contractId, address, moves);
      let refused = false;
      if (moves.length > 0 && !(answer.ok && fits(answer.board, moves.length))) {
        const misfit = answer.ok || (answer.reason === 'call-refused' && answer.code !== undefined && MOVES_REFUSED.includes(answer.code));
        if (misfit) {
          forgetMoves(store, key);
          refused = true;
          moves = [];
          answer = await readBoard(contractId, address, moves);
        }
      }
      if (!wanted) return;
      done = true;
      if (!answer.ok) setOpening(answer);
      else if (!fits(answer.board, moves.length)) setOpening(UNEXPECTED);
      else {
        setOpening(null);
        setNote(refused ? t('duel.battle.savedRefused', locale) : null);
        setLive({ view: answer.board, moves, from: lastMoveStart(answer.board.steps) });
        setAt(answer.board.steps.length);
      }
    })();
    return () => {
      wanted = false;
      // Not finished (React's second mount in development, or the wallet changed): the next run tries again.
      if (!done) openedFor.current = null;
    };
  }, [contractId, address, battleOpen, noBattle, openNumber, locale, openTries]);

  if (address !== null && contractId !== null && player === null) {
    return (
      <p className="m-0 text-muted-foreground" role="status">
        {t('duel.myCards.reading', locale)}
      </p>
    );
  }
  if (address === null || contractId === null || player === null) {
    return (
      <div className="flex flex-col gap-4">
        <HowToCard locale={locale} />
        {props.example === null ? null : <ExampleBattleCard example={props.example} locale={locale} />}
      </div>
    );
  }

  const store = browserMoveStore();
  const mayStillGo = startFailure?.reason === 'still-pending';

  const start = async (hand: readonly number[]) => {
    if (busy || hand.length !== DUEL_RULES.handSize || mayStillGo) return;
    setStartFailure(null);
    const before = props.battlesBefore;
    const answer = await startWait.run((onStage) => startBattle(contractId, address, hand, before, onStage), props.onBusy);
    if (!answer.ok) {
      setStartFailure(answer);
      return;
    }
    // The battle before, recorded or not, is over now: its kept moves go.
    if (live !== null) forgetMoves(store, savedMovesKey(contractId, address, live.view.number));
    setPicked(hand);
    setPicking(false);
    setRecorded(null);
    setRecordFailure(null);
    setChosen(null);
    setNote(null);
    setMoveProblem(null);
    if (answer.after.ok) {
      setUnreadStart(null);
      setLive({ view: answer.after.value, moves: [], from: 0 });
      setAt(Math.min(1, answer.after.value.steps.length));
    } else {
      setLive(null);
      setUnreadStart({ hash: answer.hash, before, picked: hand });
    }
    props.onStarted(answer.hash, before, answer.after.ok ? answer.after.value : null);
  };

  const readStartAgain = async (unread: { readonly before: number; readonly picked: readonly number[] }) => {
    setRereading(true);
    const answer = await readStartAfter(contractId, address, unread.before, unread.picked);
    setRereading(false);
    if (!answer.ok) return;
    setUnreadStart(null);
    setLive({ view: answer.value, moves: [], from: 0 });
    setAt(Math.min(1, answer.value.steps.length));
  };

  const makeMove = async (code: number) => {
    if (live === null || sending || animating || live.view.over) return;
    setChosen(null);
    setMoveProblem(null);
    setNote(null);
    setSending(true);
    const moves = [...live.moves, code];
    const answer = await readBoard(contractId, address, moves);
    setSending(false);
    if (!answer.ok) {
      setMoveProblem(answer);
      return;
    }
    if (!follows(live.view, answer.board) || answer.board.movesTaken !== moves.length || answer.board.finished) {
      setMoveProblem(UNEXPECTED);
      return;
    }
    saveMoves(store, savedMovesKey(contractId, address, live.view.number), moves);
    setLive({ view: answer.board, moves, from: live.view.steps.length });
    setAt(Math.min(live.view.steps.length + 1, answer.board.steps.length));
  };

  const record = async () => {
    if (busy || live === null || !live.view.over) return;
    setRecordFailure(null);
    const { number } = live.view;
    const moves = live.moves;
    const answer = await recordWait.run((onStage) => finishBattle(contractId, address, number, moves, onStage), props.onBusy);
    if (!answer.ok) {
      setRecordFailure(answer);
      return;
    }
    forgetMoves(store, savedMovesKey(contractId, address, number));
    setRecorded(answer.after.ok ? { kind: 'record', record: answer.after.value, hash: answer.hash } : { kind: 'unread', hash: answer.hash, number, moves });
    props.onRecorded(answer.hash, answer.after.ok ? answer.after.value : null);
  };

  const readRecordAgain = async (unread: Extract<Recorded, { readonly kind: 'unread' }>) => {
    setRereading(true);
    const answer = await readRecordAfter(contractId, address, unread.number, unread.moves);
    setRereading(false);
    if (answer.ok) setRecorded({ kind: 'record', record: answer.value, hash: unread.hash });
  };

  const approvals = (
    <div className="flex flex-col gap-1">
      <p className="m-0 text-sm">{t('duel.battle.approvals', locale)}</p>
      <p className="m-0 text-sm text-muted-foreground">{t('duel.battle.unfinishedLoss', locale)}</p>
    </div>
  );

  const noMoney = props.funded ? null : <p className="m-0 text-sm">{t('duel.wallet.noTestMoney', locale)}</p>;

  /* -------------------------------- the picker -------------------------------- */
  const showPicker = picking || (live === null && unreadStart === null && opening === null && !battleOpen);
  if (showPicker) {
    const pickedCards = picked.map((id) => props.cards.find((card) => card.id === id));
    const waiting = live !== null && recorded === null;
    return (
      <div className="flex flex-col gap-4">
        {waiting ? (
          <Card className="duel-glass">
            <CardContent className="flex flex-col items-start gap-3">
              <p className="m-0 font-medium">{t('duel.battle.openWaits', locale, { number: String(live.view.number) })}</p>
              <Button onClick={() => setPicking(false)} variant="outline">
                {t('duel.battle.backToBattle', locale)}
              </Button>
            </CardContent>
          </Card>
        ) : null}
        <Card className="duel-glass duel-glow">
          <CardHeader>
            <CardTitle>{t('duel.battle.title', locale)}</CardTitle>
            <CardDescription>{t('duel.battle.intro', locale)}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {player.cards < DUEL_RULES.handSize ? (
              <p className="m-0">{t('duel.battle.needFour', locale)}</p>
            ) : (
              <>
                <ol className="duel-hand">
                  {Array.from({ length: DUEL_RULES.handSize }, (_, place) => {
                    const card = pickedCards[place];
                    return (
                      <li className="duel-slot" data-empty={card === undefined ? 'yes' : 'no'} key={place}>
                        <span className="text-xs text-muted-foreground">{t('duel.battle.slot', locale, { n: String(place + 1) })}</span>
                        <span className="text-sm font-semibold break-words">
                          {card === undefined ? t('duel.battle.slotEmpty', locale) : cardName(card.kind, locale)}
                        </span>
                      </li>
                    );
                  })}
                </ol>
                <p className="m-0 text-sm text-muted-foreground">{t('duel.battle.pickHelp', locale)}</p>
                <ul className="duel-grid">
                  {props.cards.map((card) => {
                    const place = picked.indexOf(card.id);
                    return (
                      <li className="flex flex-col gap-2" key={card.id}>
                        <CardFace kind={card.kind} locale={locale} number={card.id} />
                        <Button
                          aria-pressed={place >= 0}
                          disabled={busy || (place < 0 && picked.length >= DUEL_RULES.handSize)}
                          onClick={() => setPicked(togglePick(picked, card.id))}
                          size="sm"
                          variant={place >= 0 ? 'default' : 'outline'}
                        >
                          {place >= 0 ? t('duel.battle.slot', locale, { n: String(place + 1) }) : t('duel.battle.pick', locale)}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
                <div className="flex flex-col items-start gap-3">
                  {approvals}
                  {noMoney}
                  <ChangeButton
                    busy={busy || picked.length !== DUEL_RULES.handSize || mayStillGo || !props.funded}
                    locale={locale}
                    onClick={() => void start(picked)}
                    wait={startWait.wait}
                  >
                    {t('duel.battle.start', locale)}
                  </ChangeButton>
                  <FailureLine failure={startFailure} locale={locale} />
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  /* --------------------------- opening, or not read yet --------------------------- */
  if (live === null) {
    if (unreadStart !== null) {
      return (
        <Card className="duel-glass">
          <CardContent className="flex flex-col items-start gap-3">
            <p className="m-0">{t('duel.battle.startedUnread', locale)}</p>
            <ExplorerLink hash={unreadStart.hash} locale={locale} />
            <Button disabled={rereading} onClick={() => void readStartAgain(unreadStart)} variant="outline">
              {t('duel.readAgain', locale)}
            </Button>
          </CardContent>
        </Card>
      );
    }
    if (opening === 'reading' || opening === null) {
      return (
        <p className="m-0 text-muted-foreground" role="status">
          {t('duel.battle.opening', locale)}
        </p>
      );
    }
    return (
      <Card className="duel-glass">
        <CardContent className="flex flex-col items-start gap-3">
          <p className="m-0 text-sm text-destructive" role="alert">
            {failureWords(opening, locale)}
          </p>
          <div className="duel-controls">
            <Button
              onClick={() => {
                openedFor.current = null;
                setOpening(null);
                setOpenTries((now) => now + 1);
              }}
              variant="outline"
            >
              {t('duel.tryAgain', locale)}
            </Button>
            <Button onClick={() => setPicking(true)} variant="ghost">
              {t('duel.result.otherCards', locale)}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  /* ---------------------------------- the board ---------------------------------- */
  const { view } = live;
  const shown =
    animating && boards !== null ? shownFromBoard(at === live.from ? settledBoard(boards[at]) : boards[at]) : shownFromView(view);
  const lit = animating && boards !== null && at > live.from ? stepPlace(view.steps[at - 1]) : null;
  const yourTurn = !animating && !view.over && !sending;
  const moves = view.moves;
  const rest = moves.find((move) => move.type === 'rest');

  const presses = new Map<number, LanePress>();
  if (yourTurn) {
    const targetWords = { play: t('duel.turn.playHere', locale), move: t('duel.turn.moveHere', locale), swap: t('duel.turn.swapHere', locale) };
    for (const [lane, target] of laneTargets(moves, chosen, view.myLanes)) {
      presses.set(lane, { label: targetWords[target.kind], lit: true, onPress: () => void makeMove(target.code) });
    }
    if (chosen?.kind === 'board') {
      presses.set(chosen.lane, { label: t('duel.turn.chosen', locale), pressed: true, onPress: () => setChosen(null) });
    } else if (chosen === null) {
      for (const lane of choosable(moves).board) {
        presses.set(lane, { label: t('duel.turn.move', locale), onPress: () => setChosen({ kind: 'board', lane }) });
      }
    }
  }

  const chosenName =
    chosen === null ? '' : cardName(chosen.kind === 'hand' ? (view.myHand[chosen.place] ?? 0) : (view.myLanes[chosen.lane]?.kind ?? 0), locale);

  return (
    <div className="flex flex-col gap-4">
      <Card className="duel-glass duel-glow">
        <CardHeader>
          <CardTitle>{t('duel.battle.yours', locale, { number: String(view.number) })}</CardTitle>
          {note === null ? null : <CardDescription role="status">{note}</CardDescription>}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div aria-label={t('duel.battle.boardLabel', locale)} className="duel-board" role="group">
            <BoardRow handCount={view.theirHand} lanes={shown.computer} light={shown.computerLight} lit={lit} locale={locale} side="computer" />
            <BoardRow lanes={shown.player} light={shown.playerLight} lit={lit} locale={locale} presses={presses} side="player" />
          </div>

          {boards === null ? null : <StepList boards={boards} from={live.from} locale={locale} steps={view.steps} to={animating ? at : view.steps.length} />}

          {animating ? (
            <div className="duel-controls">
              <Button onClick={() => setAt(view.steps.length)} variant="outline">
                <FastForward aria-hidden="true" data-icon="inline-start" />
                {t('duel.turn.skip', locale)}
              </Button>
            </div>
          ) : null}

          {sending ? (
            <p className="m-0 text-muted-foreground" role="status">
              {t('duel.turn.working', locale)}
            </p>
          ) : null}
          {moveProblem === null ? null : (
            <p className="m-0 text-sm text-destructive" role="alert">
              {failureWords(moveProblem, locale)}
            </p>
          )}

          {yourTurn ? (
            <div className="duel-turn-panel">
              <div className="duel-turn-head">
                <span>{t('duel.turn.title', locale, { turn: String(view.playerTurns + 1) })}</span>
                <span>{t('duel.turn.glow', locale, { glow: String(view.glow) })}</span>
              </div>
              <p className="m-0 text-sm">{t('duel.turn.glowRule', locale)}</p>
              <p className="m-0 text-sm">{t('duel.turn.strikeRule', locale)}</p>
              <HandRow
                chosen={chosen?.kind === 'hand' ? chosen.place : null}
                glow={view.glow}
                hand={view.myHand}
                locale={locale}
                moves={moves}
                onChoose={(place) => setChosen(chosen?.kind === 'hand' && chosen.place === place ? null : { kind: 'hand', place })}
              />
              <p className="duel-step">
                {chosen === null
                  ? t('duel.turn.howTo', locale)
                  : chosen.kind === 'hand'
                    ? t('duel.turn.forPlay', locale, { card: chosenName })
                    : t('duel.turn.forMove', locale, { card: chosenName })}
              </p>
              <div className="duel-controls">
                {chosen === null ? null : (
                  <Button onClick={() => setChosen(null)} variant="outline">
                    {t('duel.turn.again', locale)}
                  </Button>
                )}
                {rest === undefined ? null : (
                  <Button onClick={() => void makeMove(rest.code)} variant="outline">
                    <MoonStar aria-hidden="true" data-icon="inline-start" />
                    {t('duel.turn.rest', locale)}
                  </Button>
                )}
                <Button onClick={() => setPicking(true)} variant="ghost">
                  {t('duel.turn.leave', locale)}
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {!animating && view.over && view.result !== null ? (
        <Card className="duel-glass duel-glow" data-result={view.result}>
          <CardHeader>
            <CardTitle>{t('duel.result.title', locale)}</CardTitle>
            <CardDescription>{resultWords(view.result, locale)}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            {recorded === null ? (
              <>
                <p className="m-0 text-sm">{t('duel.result.recordNote', locale)}</p>
                {noMoney}
                <ChangeButton busy={busy || !props.funded} locale={locale} onClick={() => void record()} wait={recordWait.wait}>
                  {t('duel.result.record', locale)}
                </ChangeButton>
                <FailureLine failure={recordFailure} locale={locale} />
                <Button onClick={() => setPicking(true)} variant="ghost">
                  {t('duel.result.otherCards', locale)}
                </Button>
              </>
            ) : (
              <>
                {recorded.kind === 'record' ? (
                  <>
                    <p className="m-0 font-medium" role="status">
                      {t('duel.result.recorded', locale)}
                    </p>
                    {recorded.record.result === 'won' ? (
                      <div className="flex flex-col gap-2">
                        <p className="m-0">{t('duel.result.prize', locale)}</p>
                        <div className="duel-prize duel-reveal">
                          <div className="duel-flip">
                            <CardFace kind={recorded.record.prize} locale={locale} number={recorded.record.prizeCard} />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="m-0 text-sm">
                        {recorded.record.result === 'lost' ? t('duel.result.lostNote', locale) : t('duel.result.drawNote', locale)}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <p className="m-0">{t('duel.result.recordedUnread', locale)}</p>
                    <Button disabled={rereading} onClick={() => void readRecordAgain(recorded)} variant="outline">
                      {t('duel.readAgain', locale)}
                    </Button>
                  </>
                )}
                <ExplorerLink hash={recorded.hash} locale={locale} />
                {approvals}
                {noMoney}
                <div className="duel-controls">
                  <ChangeButton busy={busy || !props.funded || mayStillGo} locale={locale} onClick={() => void start(view.myCards)} wait={startWait.wait}>
                    {t('duel.result.again', locale)}
                  </ChangeButton>
                  <Button
                    onClick={() => {
                      setPicked([]);
                      setPicking(true);
                    }}
                    variant="outline"
                  >
                    {t('duel.result.otherCards', locale)}
                  </Button>
                </div>
                <FailureLine failure={startFailure} locale={locale} />
              </>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
