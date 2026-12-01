/**
 * The deal state machine — the ONE place that decides which transition is
 * allowed, for whom, and in which order. Pure; the callable below applies it
 * inside a transaction together with the listing's status.
 *
 *   (none | cancelled) --request (buyer)--> requested
 *   requested --accept (seller)--> accepted          listing active → reserved
 *   requested --decline (seller)--> cancelled
 *   requested | accepted --cancel (either)--> cancelled   reserved → active
 *   accepted --confirm (either, own half)--> accepted | completed (both)
 *                                                    listing reserved → sold
 *
 * Contact (users/{uid}/private/contact) opens on accepted and stays open after
 * completion; stats.trade moves once on completed (reputation/trade.js).
 */
const ROLES = ['buyer', 'seller'];

const TRANSITIONS = {
  request: { from: [null, 'cancelled'], by: ['buyer'] },
  accept: { from: ['requested'], by: ['seller'] },
  decline: { from: ['requested'], by: ['seller'] },
  cancel: { from: ['requested', 'accepted'], by: ['buyer', 'seller'] },
  confirm: { from: ['accepted'], by: ['buyer', 'seller'] },
};

const ACTIONS = Object.keys(TRANSITIONS);

/**
 * @param {{ status: string|null, confirmedBy?: {buyer:boolean, seller:boolean} }} deal  status null = no deal yet
 * @param {string} action
 * @param {'buyer'|'seller'|null} role  null = not a party
 * @returns {{ ok: true, status: string, confirmedBy: {buyer:boolean, seller:boolean} } | { ok: false, reason: string }}
 */
const nextDealState = (deal, action, role) => {
  const t = TRANSITIONS[action];
  if (!t) return { ok: false, reason: 'bad-action' };
  if (!ROLES.includes(role) || !t.by.includes(role)) return { ok: false, reason: 'not-allowed' };
  const status = deal ? deal.status : null;
  if (!t.from.includes(status)) return { ok: false, reason: 'bad-transition' };
  const confirmed = { buyer: false, seller: false, ...(deal && deal.confirmedBy) };

  switch (action) {
    case 'request': return { ok: true, status: 'requested', confirmedBy: { buyer: false, seller: false } };
    case 'accept': return { ok: true, status: 'accepted', confirmedBy: { buyer: false, seller: false } };
    case 'decline':
    case 'cancel': return { ok: true, status: 'cancelled', confirmedBy: confirmed };
    case 'confirm': {
      if (confirmed[role]) return { ok: false, reason: 'already-confirmed' };
      const next = { ...confirmed, [role]: true };
      return { ok: true, status: next.buyer && next.seller ? 'completed' : 'accepted', confirmedBy: next };
    }
    default: return { ok: false, reason: 'bad-action' };
  }
};

module.exports = { nextDealState, TRANSITIONS, ACTIONS };
