/**
 * The small pieces Lantern Duel's screens share: a card's face with its
 * picture, a lantern's light, and the line that says how a change ended.
 *
 * Every card's picture is the app owner's own finished artwork in
 * `public/cards/<slug>.webp` (`lib/lantern-duel/cards.ts`), shown as an
 * ordinary picture, never a picture place for Tellop to draw (`AGENTS.md` 6b).
 *
 * Colours, corners and shadows come only from the token names, through the
 * classes in the "Lantern Duel" block of `globals.css`.
 */

import { ExternalLink, Feather, Flame, Hammer, Heart, HeartPulse, Shield, Swords, Wind, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { DUEL_RULES, cardKind } from '../lib/lantern-duel/cards.ts';
import type { Ability, CardKind } from '../lib/lantern-duel/cards.ts';
import { insideTellopPreview } from '../lib/stellar/freighter.ts';
import { explorerTxUrl } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { abilityRule, abilityWords, cardName, failureWords, rarityWords } from './duel-view.ts';

const ABILITY_MARKS: Readonly<Record<Ability, LucideIcon>> = Object.freeze({
  none: Feather,
  guard: Shield,
  swift: Wind,
  mend: HeartPulse,
  breakthrough: Hammer,
  spark: Zap,
  kindle: Flame,
});

/**
 * A card kind's picture: the creature in its home, square, with the ability's
 * mark in one top corner and the cost in the other.
 */
export function CardPicture({ card, locale }: { readonly card: CardKind; readonly locale: Locale }) {
  const Mark = ABILITY_MARKS[card.ability];
  return (
    <div className="duel-card-art">
      <img alt={t(card.nameKey, locale)} className="block size-full object-cover" decoding="async" loading="lazy" src={card.art} />
      {card.ability === 'none' ? null : (
        <span aria-hidden="true" className="duel-card-mark">
          <Mark className="size-4" />
        </span>
      )}
      <span className="duel-cost" title={t('duel.card.cost', locale)}>
        <span className="sr-only">{t('duel.card.cost', locale)} </span>
        {card.cost}
      </span>
    </div>
  );
}

/**
 * One card's face: its picture, name, rarity, cost, attack, health and
 * ability. `number` is the card's own number on the network, for a card a
 * player owns.
 */
export function CardFace(props: {
  readonly kind: number;
  readonly locale: Locale;
  readonly number?: number;
  /** Shows the ability's rule under its name. */
  readonly rule?: boolean;
}) {
  const { kind, locale } = props;
  const card = cardKind(kind);
  if (card === null) {
    return (
      <article className="duel-card" data-rarity="common">
        <div className="p-3 text-sm text-muted-foreground">{cardName(kind, locale)}</div>
      </article>
    );
  }
  return (
    <article className="duel-card" data-rarity={card.rarity}>
      <CardPicture card={card} locale={locale} />
      <div className="duel-card-body">
        <h3 className="duel-card-name">{t(card.nameKey, locale)}</h3>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="duel-rarity">{rarityWords(card.rarity, locale)}</span>
          {props.number === undefined ? null : (
            <span className="duel-card-number">{t('duel.card.number', locale, { id: String(props.number) })}</span>
          )}
        </div>
        <dl className="duel-stats">
          <div className="duel-stat">
            <dt className="flex items-center" title={t('duel.card.attack', locale)}>
              <Swords aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{t('duel.card.attack', locale)}</span>
            </dt>
            <dd>{card.attack}</dd>
          </div>
          <div className="duel-stat">
            <dt className="flex items-center" title={t('duel.card.health', locale)}>
              <Heart aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{t('duel.card.health', locale)}</span>
            </dt>
            <dd>{card.health}</dd>
          </div>
        </dl>
        <p className="duel-ability">
          <span className="font-semibold text-foreground">{abilityWords(card.ability, locale)}</span>
          {props.rule === true && card.ability !== 'none' ? ` · ${abilityRule(card.ability, locale)}` : null}
        </p>
      </div>
    </article>
  );
}

/** A lantern's light, 0 to 15, as words and as fifteen lamps (marks only; the words say the number). */
export function LanternLight({ light, locale }: { readonly light: number; readonly locale: Locale }) {
  const lamps = Array.from({ length: DUEL_RULES.lanternLight }, (_, at) => at < light);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Flame aria-hidden="true" className="size-4" />
      <span className="text-sm">{t('duel.battle.light', locale, { light: String(light) })}</span>
      <span aria-hidden="true" className="duel-lamps">
        {lamps.map((lit, at) => (
          <span className="duel-lamp" data-lit={lit ? 'yes' : 'no'} key={at} />
        ))}
      </span>
    </div>
  );
}

/** The Stellar Expert link for one change, shown only outside Tellop's preview. */
export function ExplorerLink({ hash, locale }: { readonly hash: string | null; readonly locale: Locale }) {
  const link = hash !== null && !insideTellopPreview() ? explorerTxUrl(hash) : null;
  if (link === null) return null;
  return (
    <a className="inline-flex items-center gap-1 text-sm underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
      {t('wallet.seeOnExplorer', locale)}
      <ExternalLink aria-hidden="true" className="size-3.5" />
    </a>
  );
}

/** How a change ended that did not go through, in the game's words, with its link when it reached the network. */
export function FailureLine(props: {
  readonly failure: { readonly reason: StellarProblem; readonly code?: number; readonly hash: string | null } | null;
  readonly locale: Locale;
}) {
  if (props.failure === null) return null;
  return (
    <div className="flex flex-col items-start gap-1">
      <p className="m-0 text-sm text-destructive" role="alert">
        {failureWords(props.failure, props.locale)}
      </p>
      <ExplorerLink hash={props.failure.hash} locale={props.locale} />
    </div>
  );
}
