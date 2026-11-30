import { useEffect, useState } from 'react';
import { fetchIsModerator } from '../services/moderationService';

/** True once the signed-in user's token is known to carry the moderator claim. */
export const useIsModerator = (userId: string | null | undefined): boolean => {
  const [isModerator, setIsModerator] = useState(false);
  useEffect(() => {
    if (!userId) { setIsModerator(false); return; }
    let cancelled = false;
    fetchIsModerator().then((value) => { if (!cancelled) setIsModerator(value); });
    return () => { cancelled = true; };
  }, [userId]);
  return isModerator;
};
