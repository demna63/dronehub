/**
 * Listing photo pipeline.
 *
 * The browser uploads to a private inbox, listing-uploads/{uid}/{listingId}/…
 * (storage.rules: owner-only, image/*, never public). This finalize trigger:
 *   1. re-encodes with sharp — auto-rotates by the EXIF orientation, then
 *      writes WebP WITHOUT any metadata, so GPS and camera EXIF never reach
 *      the public file;
 *   2. resizes to ≤ 1600 px on the long edge;
 *   3. saves listings/{uid}/{listingId}/{ts}.webp (public read) and appends
 *      its URL to the listing (≤ 8, seller-owned, not sold/removed);
 *   4. deletes the original, whatever happened — it is never kept.
 */
const crypto = require('node:crypto');
const sharp = require('sharp');
const { FieldValue } = require('firebase-admin/firestore');
const { MARKET } = require('./policy');

const INBOX = /^listing-uploads\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})\/[^/]+$/;

/** Pure: any image buffer → metadata-free WebP within the size limit. */
const processImage = async (input) => {
  const { data, info } = await sharp(input, { failOn: 'error', limitInputPixels: 80_000_000 })
    .rotate()
    .resize({ width: MARKET.photo.maxEdgePx, height: MARKET.photo.maxEdgePx, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: MARKET.photo.webpQuality })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
};

/** A Firebase-style download URL for `path` (also for the Storage emulator). */
const downloadUrl = (bucketName, path, token) => {
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST
    ? `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}`
    : 'https://firebasestorage.googleapis.com';
  return `${host}/v0/b/${bucketName}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
};

/** Saves processed WebP bytes as a public listing photo; returns its path and URL. */
const storeListingPhoto = async (bucket, uid, listingId, webp) => {
  const path = `listings/${uid}/${listingId}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.webp`;
  const token = crypto.randomUUID();
  await bucket.file(path).save(webp, {
    resumable: false,
    contentType: 'image/webp',
    metadata: { cacheControl: 'public, max-age=31536000, immutable', metadata: { firebaseStorageDownloadTokens: token } },
  });
  return { path, url: downloadUrl(bucket.name, path, token) };
};

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {import('@google-cloud/storage').Bucket} bucket
 * @param {{ name: string, contentType?: string, size?: number|string }} object
 * @returns {Promise<'ignored'|'added'|'rejected'|'full'>}
 */
const handleListingUpload = async (db, bucket, object) => {
  const m = INBOX.exec(object.name || '');
  if (!m) return 'ignored';
  const [, uid, listingId] = m;
  const original = bucket.file(object.name);
  try {
    const listingRef = db.doc(`listings/${listingId}`);
    const listing = await listingRef.get();
    if (!listing.exists || listing.get('sellerUid') !== uid || ['sold', 'removed'].includes(listing.get('status'))) return 'rejected';
    if ((listing.get('photos') || []).length >= MARKET.listing.maxPhotos) return 'full';
    if (Number(object.size) > MARKET.photo.uploadMaxMb * 1024 * 1024) return 'rejected';

    const [input] = await original.download();
    let out;
    try { out = await processImage(input); } catch { return 'rejected'; } // not a decodable image

    const { path, url } = await storeListingPhoto(bucket, uid, listingId, out.data);

    const added = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(listingRef);
      const photos = fresh.exists ? fresh.get('photos') || [] : [];
      if (!fresh.exists || photos.length >= MARKET.listing.maxPhotos || ['sold', 'removed'].includes(fresh.get('status'))) return false;
      tx.update(listingRef, { photos: [...photos, url], photoPaths: FieldValue.arrayUnion(path), updatedAt: FieldValue.serverTimestamp() });
      return true;
    });
    if (!added) { await bucket.file(path).delete({ ignoreNotFound: true }); return 'full'; }
    return 'added';
  } finally {
    await original.delete({ ignoreNotFound: true });
  }
};

/** Seller removes one photo (listing field + public file). */
const removeListingPhoto = async (db, bucket, { uid, listingId, index }) => {
  const { fail } = require('./policy');
  const ref = db.doc(`listings/${listingId}`);
  const path = await db.runTransaction(async (tx) => {
    const l = await tx.get(ref);
    if (!l.exists) throw fail('not-found', 'listing-not-found');
    if (l.get('sellerUid') !== uid) throw fail('permission-denied', 'not-seller');
    const photos = l.get('photos') || [];
    const paths = l.get('photoPaths') || [];
    if (!Number.isInteger(index) || index < 0 || index >= photos.length) throw fail('invalid-argument', 'bad-index');
    const url = photos[index];
    const p = paths.find((x) => url.includes(encodeURIComponent(x))) || null;
    tx.update(ref, {
      photos: photos.filter((_, i) => i !== index),
      ...(p ? { photoPaths: paths.filter((x) => x !== p) } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return p;
  });
  if (path) await bucket.file(path).delete({ ignoreNotFound: true });
  return { removed: true };
};

module.exports = { processImage, storeListingPhoto, handleListingUpload, removeListingPhoto, INBOX };
