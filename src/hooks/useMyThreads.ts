import { useEffect, useState } from 'react';
import { unreadTotal, watchMyThreads } from '../services/threadsService';
import type { TradeThread } from '../types';

export interface MyThreadsState {
  threads: TradeThread[] | null;
  unread: number;
  error: boolean;
}

/**
 * The signed-in member's threads, live (one listener). Used by the inbox and
 * by the navigation's unread counter.
 */
export const useMyThreads = (uid: string | null | undefined): MyThreadsState => {
  const [state, setState] = useState<MyThreadsState>({ threads: null, unread: 0, error: false });

  useEffect(() => {
    if (!uid) { setState({ threads: null, unread: 0, error: false }); return undefined; }
    return watchMyThreads(
      uid,
      (threads) => setState({ threads, unread: unreadTotal(threads, uid), error: false }),
      () => setState((s) => ({ ...s, error: true })),
    );
  }, [uid]);

  return state;
};
