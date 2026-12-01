/**
 * Drone parts taxonomy — shared by LEARN builds and (next) TRADE classifieds.
 *
 * Categories only: brand and model stay free text for now (no catalogue). The
 * label of a category is the i18n key `part_category_<id>`.
 */
export const PART_CATEGORIES = [
  'frame', 'motors', 'esc', 'fc', 'aio', 'vtx', 'camera', 'rx', 'antenna', 'props', 'battery', 'gps', 'other',
] as const;

export type PartCategory = (typeof PART_CATEGORIES)[number];

export const isPartCategory = (value: unknown): value is PartCategory =>
  typeof value === 'string' && (PART_CATEGORIES as readonly string[]).includes(value);

export const PART_TEXT_MAX = 80;
export const PART_NOTE_MAX = 200;

export interface Part {
  category: PartCategory;
  brand: string;
  model: string;
  note?: string;
}

/** Trim and collapse whitespace; free text keeps its case, but "  T-Motor " and "T-Motor" match. */
export const normalizePartText = (value: string): string => value.normalize('NFKC').replace(/\s+/g, ' ').trim();

/** Case-insensitive key for grouping/matching ("tmotor" ≈ "T-Motor" is NOT attempted). */
export const partKey = (p: Pick<Part, 'brand' | 'model'>): string =>
  `${normalizePartText(p.brand).toLocaleLowerCase()}|${normalizePartText(p.model).toLocaleLowerCase()}`;

/** Normalised part, or null when it cannot be stored. */
export const normalizePart = (input: { category?: unknown; brand?: unknown; model?: unknown; note?: unknown }): Part | null => {
  if (!isPartCategory(input.category)) return null;
  const brand = typeof input.brand === 'string' ? normalizePartText(input.brand) : '';
  const model = typeof input.model === 'string' ? normalizePartText(input.model) : '';
  const note = typeof input.note === 'string' ? normalizePartText(input.note) : '';
  if (model === '' || brand.length > PART_TEXT_MAX || model.length > PART_TEXT_MAX || note.length > PART_NOTE_MAX) return null;
  return { category: input.category, brand, model, ...(note ? { note } : {}) };
};

/** Parts grouped in taxonomy order (for display). */
export const groupParts = (parts: readonly Part[]): [PartCategory, Part[]][] =>
  PART_CATEGORIES.map((c) => [c, parts.filter((p) => p.category === c)] as [PartCategory, Part[]]).filter(([, list]) => list.length > 0);
