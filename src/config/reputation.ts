/**
 * Pilot reputation configuration — the SPA's typed view of
 * `functions/config/reputation.json`, the single source of truth shared with
 * the Cloud Functions. Change values there, never here.
 */
import raw from '../../functions/config/reputation.json';

export type TrustLevel = 0 | 1 | 2 | 3;
export type RegionId = (typeof raw.regions)[number];
export type DisciplineId = (typeof raw.disciplines)[number];
export type RadioProtocolId = (typeof raw.radioProtocols)[number];

export const REPUTATION = {
  /** Non-pilot accounts (the news-agent bot): never earn reputation, show no signals. */
  excludedUids: raw.excludedUids as readonly string[],
  /** Weight of one rating or review by an account at a given trust level. */
  voteWeightByTrustLevel: raw.voteWeightByTrustLevel as Readonly<Record<`${TrustLevel}`, number>>,
  checkIn: raw.checkIn,
  trust: raw.trust,
  recentWindowDays: raw.recentWindowDays,
  reviewRating: raw.reviewRating,
  regions: raw.regions as readonly string[],
  disciplines: raw.disciplines as readonly string[],
  radioProtocols: raw.radioProtocols as readonly string[],
} as const;

export const isReputationExcluded = (uid: string | null | undefined): boolean =>
  Boolean(uid) && REPUTATION.excludedUids.includes(uid as string);

export const TRUST_LEVELS: readonly TrustLevel[] = [0, 1, 2, 3];

/** Weight of a rating/review cast by an account at `trustLevel`; unknown → lowest. */
export const voteWeight = (trustLevel: unknown): number => {
  const key = String(trustLevel) as `${TrustLevel}`;
  return REPUTATION.voteWeightByTrustLevel[key] ?? REPUTATION.voteWeightByTrustLevel['0'];
};
