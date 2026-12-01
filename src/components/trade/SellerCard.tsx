import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import Avatar from '../Avatar';
import TrustBadges from '../profile/TrustBadges';
import ReputationSignals from '../profile/ReputationSignals';
import { useLanguage } from '../../contexts/useLanguage';
import type { ReputationStats } from '../../types';
import { CARD } from './tradeUi';

interface SellerCardProps {
  uid: string;
  /** Shown to visitors, who cannot read users/{uid}: copied onto the listing by the server. */
  fallbackName?: string;
  fallbackAvatar?: string;
  fallbackTrusted?: boolean;
  signedIn: boolean;
  label?: string;
}

interface SellerProfile { name: string; avatar: string; trustLevel?: number; restricted?: boolean; stats?: ReputationStats }

/**
 * The other party at a glance: name, trust level, a restriction (never its
 * reason) and the three reputation signals. Signed-in members read the live
 * profile; visitors see what the listing carries.
 */
const SellerCard: React.FC<SellerCardProps> = ({ uid, fallbackName, fallbackAvatar, fallbackTrusted, signedIn, label }) => {
  const { t } = useLanguage();
  const [profile, setProfile] = useState<SellerProfile | null>(null);

  useEffect(() => {
    if (!signedIn) { setProfile(null); return undefined; }
    let cancelled = false;
    getDoc(doc(db, 'users', uid))
      .then((snap) => {
        if (cancelled || !snap.exists()) return;
        const d = snap.data();
        setProfile({
          name: String(d.name ?? ''),
          avatar: String(d.avatar ?? ''),
          trustLevel: typeof d.trustLevel === 'number' ? d.trustLevel : 0,
          restricted: d.restricted === true,
          stats: d.stats as ReputationStats | undefined,
        });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [uid, signedIn]);

  const name = profile?.name || fallbackName || t('trade_seller_unknown');
  const avatar = profile?.avatar || fallbackAvatar || '';
  const trustLevel = profile ? profile.trustLevel : fallbackTrusted ? 1 : 0;

  return (
    <section aria-label={label ?? t('trade_seller')} className={`${CARD} p-4`}>
      <p className="text-xs font-bold text-ink-3">{label ?? t('trade_seller')}</p>
      <div className="mt-2 flex items-center gap-3">
        <Avatar src={avatar} name={name} size={44} />
        <div className="min-w-0">
          <Link to={`/u/${uid}`} className="block truncate text-sm font-extrabold text-ink hover:underline">{name}</Link>
          <div className="mt-1"><TrustBadges trustLevel={trustLevel} restricted={profile?.restricted} /></div>
        </div>
      </div>
      {profile && <ReputationSignals stats={profile.stats} />}
    </section>
  );
};

export default SellerCard;
