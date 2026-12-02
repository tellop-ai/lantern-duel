import { AppMenu } from '@/components/ui/app-menu';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageFrame } from '@/components/ui/page-frame';

import { getLocale, t } from '../../lib/i18n/index.js';
import { ABILITIES, CARD_KINDS, RARITIES, rarityPercent } from '../../lib/lantern-duel/cards.ts';

import { CardFace } from '../duel-parts.tsx';
import { abilityRule, abilityWords, rarityWords } from '../duel-view.ts';

/**
 * The card set: all 24 cards of Lantern Duel, the pack odds and the battle
 * rules, in short plain words. No wallet and no network on this page: the set
 * is the page's own copy of the contract's (`lib/lantern-duel/cards.ts`,
 * checked against it by `tests/lantern-duel-cards.test.mjs`).
 *
 * Each card shows its picture, the app owner's own artwork in
 * `public/cards/` (no picture place: there is nothing for Tellop to draw).
 */

export function generateMetadata() {
  const locale = getLocale();
  return { title: `${t('duel.set.title', locale)} · ${t('duel.title', locale)}` };
}

const RULE_KEYS = Object.freeze([
  'duel.rules.lantern',
  'duel.rules.glow',
  'duel.rules.move',
  'duel.rules.pay',
  'duel.rules.strike',
  'duel.rules.fall',
  'duel.rules.end',
  'duel.rules.record',
  'duel.rules.computer',
  'duel.rules.fair',
]);

export default function CardsPage() {
  const locale = getLocale();
  return (
    <PageFrame
      actions={<AppMenu currentPath="/cards" locale={locale} />}
      className="duel-page"
      description={t('duel.set.intro', locale)}
      locale={locale}
      title={t('duel.set.title', locale)}
    >
      <div className="flex flex-col gap-6">
        <header className="duel-hero duel-glass">
          <Badge variant="outline">{t('stellar.testNetwork', locale)}</Badge>
        </header>

        <section aria-labelledby="duel-set-cards" className="flex flex-col gap-3">
          <h2 className="duel-section-title m-0" id="duel-set-cards">
            {t('duel.set.cardsTitle', locale)}
          </h2>
          <ul className="duel-grid">
            {CARD_KINDS.map((card) => (
              <li key={card.kind}>
                <CardFace kind={card.kind} locale={locale} rule />
              </li>
            ))}
          </ul>
        </section>

        <div className="grid gap-4 md:grid-cols-2">
          <Card className="duel-glass duel-glow">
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

          <Card className="duel-glass">
            <CardHeader>
              <CardTitle>{t('duel.set.abilitiesTitle', locale)}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="m-0 flex flex-col gap-2">
                {ABILITIES.map((ability) => (
                  <div key={ability}>
                    <dt className="font-semibold">{abilityWords(ability, locale)}</dt>
                    <dd className="m-0 text-sm text-muted-foreground">{abilityRule(ability, locale)}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
        </div>

        <Card className="duel-glass">
          <CardHeader>
            <CardTitle>{t('duel.set.rulesTitle', locale)}</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="m-0 flex list-decimal flex-col gap-2 pl-5">
              {RULE_KEYS.map((key) => (
                <li key={key}>{t(key, locale)}</li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>
    </PageFrame>
  );
}
