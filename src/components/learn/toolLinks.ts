import { buildSpecDeepLink, type BuildSpecV1 } from '../../contracts/buildSpec';
import { SITE_ORIGIN } from '../../utils/routeMeta';

/**
 * `&return=` for the PID calculator: the Georgian canonical build page (the
 * calculator accepts only `https://dronehub.ge/builds/…`). Kept out of
 * `buildSpec.ts`, which the tools copy byte for byte.
 */
export const pidDeepLink = (spec: BuildSpecV1, buildId?: string): string => {
  const link = buildSpecDeepLink('pid', spec);
  if (!buildId) return link;
  return `${link}&return=${encodeURIComponent(`${SITE_ORIGIN}/builds/${encodeURIComponent(buildId)}`)}`;
};
