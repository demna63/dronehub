/**
 * Reports → automatic hiding and moderator decisions for listings.
 *
 * A report's id is `${targetType}_${targetId}_${reporterUid}` (rules), so one
 * member reports one thing once. When a listing reaches
 * marketplace.reportsToAutoHide (3) distinct reports it is hidden —
 * status `removed`, removedReason `pending-review`, previous status kept — and
 * waits in the moderators' queue. Re-delivery changes nothing.
 */
const { FieldValue } = require('firebase-admin/firestore');
const { MARKET, fail } = require('./policy');

const TX = { maxAttempts: 10 };

/** @returns {Promise<'not-listing'|'below-threshold'|'hidden'|'already-hidden'|'missing'>} */
const onReportCreated = async (db, reportId) => {
  const report = await db.doc(`reports/${reportId}`).get();
  if (!report.exists || report.get('targetType') !== 'listing') return 'not-listing';
  const listingId = report.get('targetId');
  const reports = await db.collection('reports')
    .where('targetType', '==', 'listing').where('targetId', '==', listingId).where('status', '==', 'open').get();
  const reporters = new Set(reports.docs.map((d) => d.get('reporterUid')));
  if (reporters.size < MARKET.reportsToAutoHide) return 'below-threshold';

  return db.runTransaction(async (tx) => {
    const ref = db.doc(`listings/${listingId}`);
    const listing = await tx.get(ref);
    if (!listing.exists) return 'missing';
    if (listing.get('status') === 'removed') return 'already-hidden';
    tx.update(ref, {
      status: 'removed', removedReason: 'pending-review', previousStatus: listing.get('status'),
      hiddenAt: FieldValue.serverTimestamp(), reportCount: reporters.size,
    });
    return 'hidden';
  }, TX);
};

/**
 * Moderator: restore a hidden listing (to its previous status, or expired if
 * its time ran out) or remove it for good. Closes its open reports either way.
 */
const moderateListing = async (db, { callerUid, callerIsModerator, listingId, action, nowMs }) => {
  if (!callerIsModerator) throw fail('permission-denied', 'not-moderator');
  if (!['restore', 'remove'].includes(action)) throw fail('invalid-argument', 'bad-action');
  const now = nowMs ?? Date.now();
  const ref = db.doc(`listings/${listingId}`);
  const result = await db.runTransaction(async (tx) => {
    const l = await tx.get(ref);
    if (!l.exists) throw fail('not-found', 'listing-not-found');
    if (action === 'restore') {
      if (l.get('status') !== 'removed') return l.get('status');
      const prev = l.get('previousStatus') || 'draft';
      const exp = l.get('expiresAt');
      const next = prev === 'active' && exp && exp.toMillis() <= now ? 'expired' : prev;
      tx.update(ref, { status: next, removedReason: FieldValue.delete(), previousStatus: FieldValue.delete(), restoredBy: callerUid, restoredAt: FieldValue.serverTimestamp() });
      return next;
    }
    tx.update(ref, {
      status: 'removed', removedReason: 'moderator', removedBy: callerUid, removedAt: FieldValue.serverTimestamp(),
      ...(l.get('status') !== 'removed' ? { previousStatus: l.get('status') } : {}),
    });
    return 'removed';
  }, TX);
  const open = await db.collection('reports').where('targetType', '==', 'listing').where('targetId', '==', listingId).where('status', '==', 'open').get();
  const batch = db.batch();
  open.docs.forEach((d) => batch.update(d.ref, { status: action === 'restore' ? 'dismissed' : 'resolved', resolvedBy: callerUid, resolvedAt: FieldValue.serverTimestamp() }));
  if (!open.empty) await batch.commit();
  return { status: result, reportsClosed: open.size };
};

module.exports = { onReportCreated, moderateListing };
