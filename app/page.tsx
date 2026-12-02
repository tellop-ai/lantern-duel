import { AppMenu } from '@/components/ui/app-menu';
import { Badge } from '@/components/ui/badge';
import { PageFrame } from '@/components/ui/page-frame';

import { getLocale, t } from '../lib/i18n/index.js';
import { exampleFromFile } from '../lib/stellar/lantern-duel.ts';
import { loadContractRecord } from '../lib/stellar/server.ts';
import example from '../lib/lantern-duel/example-battle.json' with { type: 'json' };

import { DuelGame } from './duel-game.tsx';

/**
 * The first page: Lantern Duel, a card battle game on Stellar's test network.
 *
 * `data-tellop-app-marker` is what Tellop's health probe looks for: a page that
 * renders it has really mounted. Keep it on the outermost element of the first
 * page. (The kit's own starting page, its fundraiser and notes, is kept whole
 * and placed nowhere in `kit-start-page.tsx`.)
 *
 * The game's contract is in `contracts/lantern-duel/`. Its address comes only
 * from its record, `stellar/contracts/lantern-duel.json`, which Tellop writes
 * when the person publishes it: this page reads that record on every request
 * (never imports it) and hands the address, or `null` before publishing, to
 * the one client component that plays the game. The server reaches no network.
 */
export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return { title: t('duel.title', getLocale()) };
}

/** The example battle the Battle tab shows with no wallet: a battle the contract's own code played, board by board. */
const EXAMPLE = exampleFromFile(example);

export default async function Page() {
  const locale = getLocale();
  const record = await loadContractRecord('lantern-duel');
  const contractId = record.published ? record.contractId : null;

  return (
    <PageFrame
      actions={<AppMenu currentPath="/" locale={locale} />}
      className="duel-page"
      data-tellop-app-marker="ok"
      description={t('duel.tagline', locale)}
      locale={locale}
      title={t('duel.title', locale)}
    >
      <div className="flex flex-col gap-6">
        <header className="duel-hero duel-glass">
          <Badge variant="outline">{t('stellar.testNetwork', locale)}</Badge>
          <p className="m-0 text-sm">{t('duel.testMoneyOnly', locale)}</p>
          {contractId === null ? <p className="m-0 text-sm font-medium">{t('duel.notPublished', locale)}</p> : null}
        </header>
        <DuelGame contractId={contractId} example={EXAMPLE} locale={locale} />
      </div>
    </PageFrame>
  );
}
