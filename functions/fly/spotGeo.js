/**
 * Spots carry a server-written `geohash` (precision 10, geofire-common) so the
 * map can query by viewport. The client never writes it (firestore.rules), so
 * a pin cannot be filed under another area's queries.
 *
 * Idempotent: the trigger writes only when the stored hash differs from the one
 * derived from lat/lng, so its own write re-fires once and stops.
 */
const { geohashForLocation } = require('geofire-common');

const GEOHASH_PRECISION = 10;

const isCoordinate = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

/** The hash for a spot document's data, or null when it has no usable position. */
const geohashOf = (data) => {
  if (!data || !isCoordinate(data.lat, 90) || !isCoordinate(data.lng, 180)) return null;
  return geohashForLocation([data.lat, data.lng], GEOHASH_PRECISION);
};

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {string} spotId
 * @param {Record<string, unknown> | undefined} after the document after the write (undefined = deleted)
 * @returns {Promise<'deleted'|'unchanged'|'updated'|'cleared'>}
 */
const syncSpotGeohash = async (db, spotId, after) => {
  if (!after) return 'deleted';
  const hash = geohashOf(after);
  if ((after.geohash ?? null) === hash) return 'unchanged';
  const { FieldValue } = require('firebase-admin/firestore');
  await db.doc(`spots/${spotId}`).update({ geohash: hash ?? FieldValue.delete() });
  return hash ? 'updated' : 'cleared';
};

module.exports = { syncSpotGeohash, geohashOf, GEOHASH_PRECISION };
