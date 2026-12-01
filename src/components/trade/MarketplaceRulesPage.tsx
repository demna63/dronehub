import React from 'react';
import { Link } from 'react-router-dom';
import PageHeader from '../PageHeader';
import { useLanguage } from '../../contexts/useLanguage';
import { MARKETPLACE_POLICY, type MarketplacePolicy, type PolicyReference } from '../../config/marketplace-policy';

/** Widened to the interface so heterogeneous lists can be walked uniformly. */
const POLICY: MarketplacePolicy = MARKETPLACE_POLICY;
import { LISTING_REGIONS } from '../../config/marketplaceReview';
import { CARD, categoryKey, regionKey } from './tradeUi';

/**
 * /marketplace/rules — the owner's policy, rendered straight from
 * MARKETPLACE_POLICY. No policy text is written here: headings and labels are
 * interface strings, every rule, notice and source comes from the file.
 */

const H2 = 'text-lg font-extrabold text-ink';
const RULE = `${CARD} p-4`;

/** Unique sources across the whole policy, in first-seen order. */
const allSources = (): PolicyReference['source'][] => {
  const refs: readonly PolicyReference[] = [
    ...POLICY.prohibited.flatMap((r) => r.references),
    ...POLICY.restricted.flatMap((r) => r.references),
    ...POLICY.categoryNotices.flatMap((n) => n.references),
    ...POLICY.shippingWarnings.lipo.references,
  ];
  const seen = new Map<string, PolicyReference['source']>();
  for (const r of refs) if (!seen.has(r.source.url)) seen.set(r.source.url, r.source);
  return [...seen.values()];
};

const MarketplaceRulesPage: React.FC = () => {
  const { t, language } = useLanguage();
  const P = POLICY;
  const reviewedAt = P.reviewedAt ? new Date(P.reviewedAt) : null;
  const sources = allSources();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 pb-16">
      <PageHeader title={t('route_market_rules')} subtitle={t('market_rules_subtitle')} />

      <p className="text-xs text-ink-3">
        {t('market_rules_version', { version: P.version })}
        {reviewedAt && !Number.isNaN(reviewedAt.getTime()) && (
          <> · {t('market_rules_reviewed_at')} <time dateTime={P.reviewedAt ?? undefined}>{reviewedAt.toLocaleDateString(language === 'ka' ? 'ka-GE' : 'en-GB', { dateStyle: 'long' })}</time></>
        )}
      </p>

      <section aria-labelledby="rules-safety"><h2 id="rules-safety" className={H2}>{t('market_rules_safety')}</h2>
        <p className="mt-2 text-sm text-ink-2">{P.safetyNotice[language]}</p>
      </section>

      <section aria-labelledby="rules-prohibited">
        <h2 id="rules-prohibited" className={H2}>{t('market_rules_prohibited')}</h2>
        <ul className="mt-3 space-y-3">
          {P.prohibited.map((r) => (
            <li key={r.id} className={RULE}>
              <h3 className="font-bold text-ink">{r.title[language]}</h3>
              <p className="mt-1 text-sm text-ink-2">{r.description[language]}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="rules-restricted">
        <h2 id="rules-restricted" className={H2}>{t('market_rules_restricted')}</h2>
        <p className="mt-1 text-xs text-ink-3">{t('market_rules_restricted_hint')}</p>
        <ul className="mt-3 space-y-3">
          {P.restricted.map((r) => (
            <li key={r.id} className={RULE}>
              <h3 className="font-bold text-ink">{r.title[language]}</h3>
              <p className="mt-1 text-sm text-ink-2">{r.description[language]}</p>
              <p className="mt-2 text-xs text-ink-3">{t('market_rules_applies_to')}: {r.appliesTo.map((c) => t(categoryKey(c))).join(', ')}</p>
              <p className="mt-2 text-xs text-ink-2"><span className="font-bold">{t('market_rules_buyer_notice')}:</span> {r.buyerNotice[language]}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="rules-notices">
        <h2 id="rules-notices" className={H2}>{t('market_rules_category_notices')}</h2>
        <ul className="mt-3 space-y-3">
          {P.categoryNotices.map((n) => (
            <li key={n.category} className={RULE}>
              <h3 className="font-bold text-ink">{t(categoryKey(n.category))}</h3>
              <p className="mt-1 text-sm text-ink-2">{n.notice[language]}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="rules-lipo">
        <h2 id="rules-lipo" className={H2}>{t('market_rules_lipo')}</h2>
        <p className="mt-2 text-sm text-ink-2">{P.shippingWarnings.lipo.text[language]}</p>
        <p className="mt-2 text-xs text-ink-3">{t('market_rules_applies_to')}: {P.shippingWarnings.lipo.appliesTo.map((c) => t(categoryKey(c))).join(', ')}</p>
      </section>

      <section aria-labelledby="rules-domestic">
        <h2 id="rules-domestic" className={H2}>{t('market_rules_domestic')}</h2>
        <p className="mt-2 text-sm text-ink-2">{LISTING_REGIONS.map((r) => t(regionKey(r))).join(', ')}</p>
      </section>

      <section aria-labelledby="rules-declaration">
        <h2 id="rules-declaration" className={H2}>{t('market_rules_declaration')}</h2>
        <blockquote className="mt-2 border-l-2 border-white/10 pl-3 text-sm text-ink-2">{P.sellerDeclaration[language]}</blockquote>
      </section>

      <section aria-labelledby="rules-sources">
        <h2 id="rules-sources" className={H2}>{t('market_rules_sources')}</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {sources.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">{s.title}</a>
            </li>
          ))}
        </ul>
      </section>

      <Link to="/market" className="text-sm font-bold text-accent hover:underline">{t('route_market')}</Link>
    </div>
  );
};

export default MarketplaceRulesPage;
