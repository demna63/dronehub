/**
 * dealAction callable: applies the state machine (dealMachine.js) to one deal
 * and its listing in a single transaction, so two sellers' taps, two buyers'
 * accepts or a retry cannot leave them disagreeing.
 */
const { FieldValue } = require('firebase-admin/firestore');
const { nextDealState } = require('./dealMachine');
const { fail } = require('./policy');

const TX = { maxAttempts: 25 };
const dealIdFor = (listingId, buyerUid) => `${listingId}_${buyerUid}`;

/**
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ uid: string, action: string, listingId?: string, dealId?: string }} input
 *        `request` takes listingId; every other action takes dealId.
 * @returns {Promise<{ dealId: string, status: string, listingStatus: string }>}
 */
const dealAction = (db, { uid, action, listingId, dealId }) => db.runTransaction(async (tx) => {
  const id = action === 'request' ? dealIdFor(listingId, uid) : dealId;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{3,300}$/.test(id)) throw fail('invalid-argument', 'bad-id');
  const dealRef = db.doc(`deals/${id}`);
  const deal = await tx.get(dealRef);
  const lid = deal.exists ? deal.get('listingId') : listingId;
  const listingRef = db.doc(`listings/${lid}`);
  const [listing, actor] = await Promise.all([tx.get(listingRef), tx.get(db.doc(`users/${uid}`))]);
  if (!listing.exists) throw fail('not-found', 'listing-not-found');

  const sellerUid = listing.get('sellerUid');
  const buyerUid = deal.exists ? deal.get('buyerUid') : uid;
  const role = uid === buyerUid && uid !== sellerUid ? 'buyer' : uid === sellerUid && deal.exists ? 'seller' : null;
  if (action === 'request' && uid === sellerUid) throw fail('failed-precondition', 'own-listing');

  const restricted = actor.exists && actor.get('restricted') === true;
  if (restricted && (action === 'request' || action === 'accept')) throw fail('permission-denied', 'restricted');

  const next = nextDealState(deal.exists ? deal.data() : null, action, role);
  if (!next.ok) throw fail(next.reason === 'not-allowed' ? 'permission-denied' : 'failed-precondition', next.reason);

  const listingStatus = listing.get('status');
  const reservedFor = listing.get('reservedDealId') || null;
  const now = FieldValue.serverTimestamp();
  let nextListing = null;

  if (action === 'request' && listingStatus !== 'active') throw fail('failed-precondition', 'listing-unavailable');
  if (action === 'accept') {
    // Only one accepted deal per listing: the second accept finds it reserved.
    if (listingStatus !== 'active' || reservedFor) throw fail('failed-precondition', 'listing-reserved');
    nextListing = { status: 'reserved', reservedDealId: id, updatedAt: now };
  }
  if ((action === 'cancel' || action === 'decline') && reservedFor === id && listingStatus === 'reserved') {
    nextListing = { status: 'active', reservedDealId: FieldValue.delete(), updatedAt: now };
  }
  // Reported while reserved (pending-review, reason 'reports'): the deal ends, so a
  // moderator's approval must bring it back as active, not reserved.
  if ((action === 'cancel' || action === 'decline') && reservedFor === id && listingStatus === 'pending-review') {
    nextListing = { reservedDealId: FieldValue.delete(), 'moderation.previousStatus': 'active', updatedAt: now };
  }
  if (action === 'confirm' && next.status === 'completed') {
    nextListing = { status: 'sold', soldDealId: id, reservedDealId: FieldValue.delete(), soldAt: now, updatedAt: now };
  }

  if (deal.exists) {
    tx.update(dealRef, {
      status: next.status,
      confirmedBy: next.confirmedBy,
      updatedAt: now,
      ...(next.status === 'completed' ? { completedAt: now } : {}),
      ...(action === 'request' ? { requestedAt: now } : {}),
    });
  } else {
    tx.create(dealRef, {
      listingId: lid,
      buyerUid: uid,
      sellerUid,
      participants: [uid, sellerUid],
      threadId: `${lid}_${uid}`,
      status: next.status,
      confirmedBy: next.confirmedBy,
      createdAt: now,
      updatedAt: now,
      requestedAt: now,
    });
  }
  if (nextListing) tx.update(listingRef, nextListing);
  return { dealId: id, status: next.status, listingStatus: nextListing && typeof nextListing.status === 'string' ? nextListing.status : listingStatus };
}, TX);

module.exports = { dealAction, dealIdFor };
