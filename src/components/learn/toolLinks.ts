import { buildSpecDeepLink, type BuildSpecTarget, type BuildSpecV1 } from '../../contracts/buildSpec';
import { SITE_ORIGIN } from '../../utils/routeMeta';

/**
 * `&return=` for the DroneHub tools: the Georgian canonical build page (the
 * tools accept only `https://dronehub.ge/builds/…`). Kept out of
 * `buildSpec.ts`, which the tools copy byte for byte.
 */
export const toolDeepLink = (target: BuildSpecTarget, spec: BuildSpecV1, buildId?: string): string => {
  const link = buildSpecDeepLink(target, spec);
  if (!buildId) return link;
  return `${link}&return=${encodeURIComponent(`${SITE_ORIGIN}/builds/${encodeURIComponent(buildId)}`)}`;
};

