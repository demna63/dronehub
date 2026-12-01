import { REPUTATION } from '../config/reputation';

/**
 * Pin colours are data colours, one per spot type (functions/config/reputation.json
 * `fly.spotTypes`). The rest of the map stays on the one accent.
 */
const TYPE_COLORS: Record<string, string> = {
  field: '#34d399',
  bando: '#fb7185',
  mountain: '#a78bfa',
  urban: '#fbbf24',
  water: '#60a5fa',
  track: '#f472b6',
  other: '#94a3b8',
};

export const SPOT_TYPES: readonly { id: string; labelKey: string; color: string }[] =
  REPUTATION.fly.spotTypes.map((id) => ({ id, labelKey: `spot_type_${id}`, color: TYPE_COLORS[id] ?? TYPE_COLORS.other }));

export const spotTypeOf = (id: string) => SPOT_TYPES.find((type) => type.id === id);

/** Owner permission matters before anyone flies here. */
export const needsPermissionWarning = (spot: { type: string; permission: string }): boolean =>
  spot.type === 'bando' || spot.permission === 'ask-owner' || spot.permission === 'private';
