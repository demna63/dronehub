/**
 * Reports → automatic hiding and moderator decisions for listings.
 *
 * A report's id is `${targetType}_${targetId}_${reporterUid}` (rules), so one
 * member reports one thing once. When a listing reaches
 * marketplace.reportsToAutoHide (3) distinct reports it is hidden and
 * waits in the moderators' queue — status `pending-review`, reason `reports`,
 * the status it had kept. Re-delivery changes nothing.
 */
const { FieldValue, Timestamp } = require('firebase-admin/firestore');

const DAY = 86_400_000;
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
    const status = listing.get('status');
    if (status === 'removed' || (status === 'pending-review' && listing.get('moderation.reason') === 'reports')) return 'already-hidden';
    tx.update(ref, {
      status: 'pending-review',
      moderation: {
        reason: 'reports', flags: listing.get('moderation.flags') || [], reportCount: reporters.size,
        previousStatus: status === 'pending-review' ? listing.get('moderation.previousStatus') || 'draft' : status,
        createdAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    });
    return 'hidden';
  }, TX);
};

/**
 * Moderator decision on a listing in `pending-review` (a policy hit or
 * reports). approve: a policy hit goes live now (fresh expiry); a reported
 * listing returns to its previous status (expired if its time ran out).
 * remove: hidden for good. Open reports are closed either way.
 */
const moderateListing = async (db, { callerUid, callerIsModerator, listingId, action, nowMs }) => {
  if (!callerIsModerator) throw fail('permission-denied', 'not-moderator');
  const act = action === 'restore' ? 'approve' : action; // 'restore' kept for older clients
  if (!['approve', 'remove'].includes(act)) throw fail('invalid-argument', 'bad-action');
  const now = nowMs ?? Date.now();
  const ts = Timestamp.fromMillis(now);
  const ref = db.doc(`listings/${listingId}`);
  const decision = (verdict) => ({ 'moderation.decision': { action: verdict, by: callerUid, at: ts } });
  const result = await db.runTransaction(async (tx) => {
    const l = await tx.get(ref);
    if (!l.exists) throw fail('not-found', 'listing-not-found');
    const status = l.get('status');
    if (act === 'approve') {
      if (status !== 'pending-review') return status;
      if (l.get('moderation.reason') === 'reports') {
        const prev = l.get('moderation.previousStatus') || 'draft';
        const exp = l.get('expiresAt');
        const next = prev === 'active' && exp && exp.toMillis() <= now ? 'expired' : prev;
        tx.update(ref, { status: next, ...decision('approve'), updatedAt: ts });
        return next;
      }
      tx.update(ref, {
        status: 'active', expiresAt: Timestamp.fromMillis(now + DAY * MARKET.listing.expiryDays), sortAt: ts,
        ...(l.get('publishedAt') ? {} : { publishedAt: ts }), ...decision('approve'), updatedAt: ts,
      });
      return 'active';
    }
    if (status === 'removed') return status;
    tx.update(ref, {
      status: 'removed', removedReason: 'moderator', removedBy: callerUid, removedAt: ts, previousStatus: status, ...decision('remove'), updatedAt: ts,
    });
    return 'removed';
  }, TX);
  const open = await db.collection('reports').where('targetType', '==', 'listing').where('targetId', '==', listingId).where('status', '==', 'open').get();
  const batch = db.batch();
  open.docs.forEach((d) => batch.update(d.ref, { status: act === 'approve' ? 'dismissed' : 'resolved', resolvedBy: callerUid, resolvedAt: FieldValue.serverTimestamp() }));
  if (!open.empty) await batch.commit();
  return { status: result, reportsClosed: open.size };
};

module.exports = { onReportCreated, moderateListing };
