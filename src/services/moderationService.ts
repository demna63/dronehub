import {
  setDoc,
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';

export type ReportTargetType = 'user' | 'post' | 'listing' | 'review' | 'event' | 'thread';
export type ReportReason = 'spam' | 'scam' | 'abuse' | 'fake' | 'other';
export const REPORT_REASONS: readonly ReportReason[] = ['spam', 'scam', 'abuse', 'fake', 'other'];

export interface Report {
  id: string;
  reporterUid: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  details?: string;
  status: 'open' | 'resolved' | 'dismissed';
}

export type ModerationAction = 'restrict' | 'unrestrict' | 'grantTrust3' | 'revokeTrust3';

/**
 * Whether the signed-in user holds the `moderator` claim. The claim is set by
 * an admin (scripts/set-moderator.mjs) and checked again by the rules and the
 * moderateUser callable — this only decides what UI to show.
 */
export const fetchIsModerator = async (): Promise<boolean> => {
  const user = auth.currentUser;
  if (!user) return false;
  const token = await user.getIdTokenResult().catch(() => null);
  return token?.claims.moderator === true;
};

export const fileReport = (
  reporterUid: string,
  targetType: ReportTargetType,
  targetId: string,
  reason: ReportReason,
  details: string,
): Promise<unknown> =>
  // One report per member per target (the id is checked by firestore.rules).
  setDoc(doc(db, 'reports', `${targetType}_${targetId}_${reporterUid}`), {
    reporterUid,
    targetType,
    targetId,
    reason,
    details: details.trim().slice(0, 1000),
    status: 'open',
    createdAt: serverTimestamp(),
  });

export const listOpenReports = async (): Promise<Report[]> => {
  const snap = await getDocs(query(collection(db, 'reports'), where('status', '==', 'open')));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Report);
};

export const closeReport = (reportId: string, moderatorUid: string, status: 'resolved' | 'dismissed'): Promise<void> =>
  updateDoc(doc(db, 'reports', reportId), { status, resolvedBy: moderatorUid, resolvedAt: serverTimestamp() });

export const moderateUser = async (
  targetUid: string,
  action: ModerationAction,
  reason = '',
): Promise<{ restricted: boolean; trustLevel: number }> => {
  // Loaded on use: the report button imports this module on every profile and
  // listing, and has no business pulling in the Functions client.
  const { getCallable } = await import('../lib/firebase/functions');
  const call = await getCallable<{ targetUid: string; action: ModerationAction; reason: string }, { restricted: boolean; trustLevel: number }>('moderateUser');
  return (await call({ targetUid, action, reason })).data;
};

export type ListingModeration = 'restore' | 'remove';

/** Moderator decision on a listing (usually one hidden by reports); closes its open reports. */
export const moderateListing = async (
  listingId: string,
  action: ListingModeration,
): Promise<{ status: string; reportsClosed: number }> => {
  const { getCallable } = await import('../lib/firebase/functions');
  const call = await getCallable<{ listingId: string; action: ListingModeration }, { status: string; reportsClosed: number }>('moderateListing');
  return (await call({ listingId, action })).data;
};
