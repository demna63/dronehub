import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

export interface PilotName { name: string; avatar: string }

/**
 * Display names for a set of uids. `users/{uid}` is readable only by signed-in
 * members, so nothing is fetched for a visitor. Fetches each uid once.
 */
export const usePilotNames = (uids: readonly string[], signedIn: boolean): Record<string, PilotName> => {
  const [names, setNames] = useState<Record<string, PilotName>>({});
  const key = [...new Set(uids)].sort().join(',');

  useEffect(() => {
    if (!signedIn || key === '') return;
    const missing = key.split(',').filter((uid) => !(uid in names));
    if (missing.length === 0) return;
    let cancelled = false;
    void Promise.all(missing.map(async (uid) => {
      const snap = await getDoc(doc(db, 'users', uid)).catch(() => null);
      return [uid, { name: String(snap?.get('name') ?? ''), avatar: String(snap?.get('avatar') ?? '') }] as const;
    })).then((entries) => {
      if (!cancelled) setNames((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    });
    return () => { cancelled = true; };
  }, [key, signedIn, names]);

  return names;
};
