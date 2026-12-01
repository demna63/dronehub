import React, { useState, useEffect } from 'react';
import { User, Post } from '../types';
import { useParams, useSearchParams } from 'react-router-dom';
import { apiService } from '../services/apiService';
import { db } from '../lib/firebase';
import { doc, getDoc, collection, query, where, getDocs, orderBy } from 'firebase/firestore';
import PostRow from './PostRow';
import { isUserAdmin } from '../utils/authUtils';
import ProfileHeader from './ProfileHeader';
import ProfileTabs from './ProfileTabs';
import ProfileEmptyState from './ProfileEmptyState';
import { Check, X } from 'lucide-react';
import EditProfileModal from './EditProfileModal';
import { useLanguage } from '../contexts/useLanguage';
import ReportButton from './moderation/ReportButton';
import PhoneVerificationCard from './profile/PhoneVerificationCard';
import { shouldOpenProfileEditor } from '../utils/profileSettings';
import ProfileBuildsGrid from './learn/ProfileBuildsGrid';

interface ProfilePageProps {
  currentUser?: User | null;
  onToggleSave?: (id: string) => void;
  onLoginClick?: () => void;
  /** Firebase Auth has not settled. `?edit=1` waits rather than being dropped. */
  authPending?: boolean;
}

const ProfilePage: React.FC<ProfilePageProps> = ({ 
  currentUser, 
  onToggleSave,
  onLoginClick,
  authPending = false,
}) => {
  const { t } = useLanguage();
  const { userId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const [profileUser, setProfileUser] = useState<User | null>(null);
  const [userPosts, setUserPosts] = useState<Post[]>([]);
  const [buildsCount, setBuildsCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'posts' | 'hangar'>('posts');
  

  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);

  // Deletion is confirmed inline rather than with `window.confirm`, which
  // blocks the whole page and cannot be styled or dismissed with Escape.
  const [pendingDelete, setPendingDelete] = useState<{ kind: 'post'; id: string } | null>(null);

  const isOwnProfile = currentUser?.id === profileUser?.id;

  useEffect(() => {
    const fetchProfileData = async () => {
      setLoading(true);
      const idToFetch = userId || currentUser?.id;
      if (!idToFetch) {
        setLoading(false);
        return;
      }

      try {
        // Fetch User
        const userDocRef = doc(db, 'users', idToFetch);
        const userDocSnap = await getDoc(userDocRef);
        if (userDocSnap.exists()) {
          setProfileUser({ id: userDocSnap.id, ...userDocSnap.data() } as User);
        } else {
          setProfileUser(null);
        }

        // Fetch Posts
        const postsQuery = query(collection(db, 'posts'), where('authorId', '==', idToFetch), orderBy('createdAt', 'desc'));
        const postsSnap = await getDocs(postsQuery);
        const fetchedPosts = postsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })) as Post[];
        setUserPosts(fetchedPosts);

      } catch (error) {
        console.error("Error fetching profile data:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchProfileData();
  }, [userId, currentUser?.id]);

  // The account menu links here with `?edit=1`. Open the existing editor once
  // the profile on screen is the signed-in pilot, then drop the flag so a
  // refresh does not open it again. A stale profile from the previous route
  // stays mounted until its replacement arrives — ignore that frame.
  useEffect(() => {
    if (authPending || loading) return;
    if (searchParams.get('edit') !== '1') return;
    if (profileUser && profileUser.id !== userId) return;

    if (shouldOpenProfileEditor(searchParams.get('edit'), currentUser?.id, profileUser?.id)) {
      setIsEditProfileOpen(true);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('edit');
    setSearchParams(next, { replace: true });
  }, [authPending, loading, currentUser?.id, profileUser, userId, searchParams, setSearchParams]);

  const handleDeletePost = async (postId: string) => {
    try {
      await apiService.deletePost(postId);
      setUserPosts(prev => prev.filter(p => p.id !== postId));
    } catch (error) {
      console.error("Error deleting post:", error);
    }
  };

  const confirmPendingDelete = async () => {
    if (!pendingDelete) return;
    const { kind, id } = pendingDelete;
    setPendingDelete(null);
    if (kind === 'post') await handleDeletePost(id);
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center py-20">
        <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!profileUser) {
    return <div className="text-center py-20 text-ink-3">{t('user_not_found')}</div>;
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-20 duration-500">
      
      <ProfileHeader
        profileUser={profileUser}
        isOwnProfile={Boolean(isOwnProfile)}
        onEditProfile={() => setIsEditProfileOpen(true)}
        postsCount={userPosts.length}
        footer={!isOwnProfile ? (
          <ReportButton
            currentUser={currentUser ?? null}
            targetType="user"
            targetId={profileUser.id}
            onLoginClick={onLoginClick ?? (() => {})}
          />
        ) : (profileUser.trustLevel ?? 0) < 1 ? (
          <PhoneVerificationCard
            onVerified={(trustLevel) => setProfileUser((u) => (u ? { ...u, trustLevel, phoneVerified: true } : u))}
          />
        ) : undefined}
      />

      {pendingDelete && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 bg-rose-500/10 border border-rose-500/30 rounded-2xl px-4 py-3"
        >
          <p className="text-sm font-bold text-rose-200">
            {t('post_delete_question_long')}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingDelete(null)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-[10px] text-xs font-bold text-ink-2 hover:text-white hover:bg-white/5 transition-colors"
            >
              <X size={14} aria-hidden="true" /> {t('action_cancel')}
            </button>
            <button
              type="button"
              onClick={() => void confirmPendingDelete()}
              className="flex items-center gap-1.5 px-3 py-2 rounded-[10px] text-xs font-bold bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 hover:text-rose-200 transition-colors"
            >
              <Check size={14} aria-hidden="true" /> {t('delete_confirm_yes')}
            </button>
          </div>
        </div>
      )}

      {/* ProfileTabs and ProfileEmptyState were imported but the markup was
          duplicated inline, so the two copies had already drifted. */}
      <ProfileTabs
        activeTab={activeTab}
        postsCount={userPosts.length}
        buildsCount={buildsCount}
        onTabChange={setActiveTab}
      />

      {/* CONTENT */}
      <div className="py-4">
        {activeTab === 'posts' && (
          userPosts.length > 0 ? (
            <div className="overflow-hidden rounded-2xl border border-line bg-surface">
              {userPosts.map((post, index) => (
                <PostRow
                  key={post.id}
                  post={post}
                  isSaved={!!currentUser?.savedPosts?.includes(post.id)}
                  onToggleSave={onToggleSave}
                  canManage={Boolean(isOwnProfile) || isUserAdmin(currentUser ?? null)}
                  // PostRow asks "delete?" inline; this deletes directly.
                  onDelete={(id) => { void handleDeletePost(id); }}
                  priority={index === 0}
                />
              ))}
            </div>
          ) : (
            <ProfileEmptyState message={isOwnProfile ? t('profile_no_posts_own') : t('profile_no_posts_other')} />
          )
        )}

        {/* Mounted while hidden so the tab shows its count before it is opened. */}
        <div hidden={activeTab !== 'hangar'}>
          <ProfileBuildsGrid ownerUid={profileUser.id} isOwner={Boolean(isOwnProfile)} onCount={setBuildsCount} />
        </div>
      </div>

      {/* EDIT PROFILE MODAL */}
      {isEditProfileOpen && profileUser && (
         <EditProfileModal 
           isOpen={isEditProfileOpen}
           currentUser={profileUser}
           onClose={() => setIsEditProfileOpen(false)}
           onUpdate={(updatedData) => {
             setProfileUser(prev => prev ? { ...prev, ...updatedData } : null);
           }}
         />
      )}

    </div>
  );
};

export default ProfilePage;