import { useEffect, useState, useCallback, useRef } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db, doc, getDoc, collection, query, where, orderBy, limit, onSnapshot } from '../lib/firebase';

/** Newest notifications kept in memory and streamed. */
const NOTIFICATION_LIMIT = 40;
import { apiService } from '../services/apiService';
import type { MeetRoomData, Notification as NotificationType, Post, User, VlogEntry } from '../types';
import type { PostCursor, PostSort } from '../services/firestoreRepository';
import { readCachedData, writeCachedData } from '../utils/offlineCache';
import { useLanguage } from '../contexts/useLanguage';
import { stripLocale } from '../utils/locale';

const readStaleCache = <T,>(key: 'posts' | 'feed' | 'vlogs' | 'meetRooms') =>
  readCachedData<T>(key, { allowStale: true });

/** Event the index.html probe dispatches when its REST page arrives. */
const FIRST_PAGE_EVENT = 'dhg:first-page';

/** Rows fetched by the inline probe in index.html, if it has resolved. */
const readFirstPageProbe = (): Post[] | null => {
  try {
    const page = (window as unknown as { __DHG_FIRST_PAGE__?: Post[] }).__DHG_FIRST_PAGE__;
    return Array.isArray(page) && page.length > 0 ? page : null;
  } catch {
    return null;
  }
};

/**
 * Whether the last visit ended signed in. Lets the shell reserve room for the
 * signed-in controls while Firebase Auth restores the session, so they do not
 * push the layout when they appear.
 */
const AUTH_HINT_KEY = 'dronehub-auth-hint';
const readAuthHint = (): boolean => {
  try {
    return window.localStorage.getItem(AUTH_HINT_KEY) === '1';
  } catch {
    return false;
  }
};
const writeAuthHint = (signedIn: boolean) => {
  try {
    if (signedIn) window.localStorage.setItem(AUTH_HINT_KEY, '1');
    else window.localStorage.removeItem(AUTH_HINT_KEY);
  } catch {
    // Storage blocked (private mode): the hint is an optimisation only.
  }
};

export const useAppData = () => {
  const { t } = useLanguage();
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  /**
   * Feed ordering. Held in a ref rather than state because fetchPosts is
   * memoised with an empty dependency list — making it depend on the sort would
   * recreate it on every change and re-trigger every effect that consumes it.
   */
  const postSortRef = useRef<PostSort>('new');
  const [postSort, setPostSortState] = useState<PostSort>('new');

  /**
   * Active category filter, as a lowercased facet. Held in a ref for the same
   * reason as the sort: `fetchPosts` must keep a stable identity.
   */
  const postFacetRef = useRef<string | null>(null);

  /**
   * Cursor for the next page, and whether one exists.
   *
   * The cursor is a Firestore document snapshot rather than a field value: the
   * `rated` ordering sorts on two fields, and a hand-built cursor would have to
   * carry both and would tie-break differently at equal scores.
   */
  const postCursorRef = useRef<PostCursor | null>(null);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [isLoadingMorePosts, setIsLoadingMorePosts] = useState(false);
  /** Guards against a scroll sentinel firing twice before the first page lands. */
  const loadingMoreRef = useRef(false);

  // fetchPosts is defined below; the ref lets setPostSort call it without
  // forcing either callback to depend on the other.
  const fetchPostsRef = useRef<((sort?: PostSort) => Promise<void>) | null>(null);

  const setPostSort = useCallback((sort: PostSort) => {
    setPostSortState(sort);
    void fetchPostsRef.current?.(sort);
  }, []);

  /**
   * Switch the category filter and reload from the first page.
   *
   * No-ops when the facet has not actually changed, because the caller is a
   * route effect that re-runs on every navigation.
   */
  const setPostFacet = useCallback((facet: string | null) => {
    const next = facet ? facet.trim().toLowerCase() : null;
    if (next === postFacetRef.current) return;
    postFacetRef.current = next;
    void fetchPostsRef.current?.();
  }, []);

  /**
   * First paint of the feed without waiting for the Firestore SDK.
   *
   * On the home route the list starts from, in order: the first page cached by
   * the last visit, or the page the inline probe in index.html fetched over
   * REST (`window.__DHG_FIRST_PAGE__`). Both hold the default newest-first
   * order, so fetchPosts() below replaces them with the same rows and nothing
   * shifts. The cache key is `feed`, not the older `posts` entry, which stored
   * the rated order. Category routes start empty: an unfiltered list there
   * would flash the wrong posts before the facet query lands.
   */
  const [posts, setPosts] = useState<Post[]>(() => {
    if (typeof window === 'undefined' || stripLocale(window.location.pathname) !== '/') return [];
    const cached = readStaleCache<Post[]>('feed');
    if (cached && cached.length > 0) return cached;
    return readFirstPageProbe() ?? [];
  });
  const [notifications, setNotifications] = useState<NotificationType[]>([]);
  const [vlogs, setVlogs] = useState<VlogEntry[]>([]);
  const [meetRooms, setMeetRooms] = useState<MeetRoomData[]>([]);
  /** True until Firebase Auth has restored (or ruled out) a session. */
  const [loading, setLoading] = useState(true);
  const [authHint] = useState(readAuthHint);
  // Distinct from `loading`, which only tracks auth. The feed used to bind its
  // spinner to the auth flag, so a cold visit showed "no posts yet" while the
  // query was still in flight — and showed the same thing when it failed.
  const [postsLoading, setPostsLoading] = useState(true);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(() => typeof window !== 'undefined' ? !window.navigator.onLine : false);

  useEffect(() => {
    const updateConnectivity = () => setIsOffline(!window.navigator.onLine);
    updateConnectivity();

    window.addEventListener('online', updateConnectivity);
    window.addEventListener('offline', updateConnectivity);

    return () => {
      window.removeEventListener('online', updateConnectivity);
      window.removeEventListener('offline', updateConnectivity);
    };
  }, []);

  useEffect(() => {
    const cachedVlogs = readStaleCache<VlogEntry[]>('vlogs');
    const cachedMeetRooms = readStaleCache<MeetRoomData[]>('meetRooms');

    if (cachedVlogs) setVlogs(cachedVlogs);
    if (cachedMeetRooms) setMeetRooms(cachedMeetRooms);
  }, []);

  /**
   * The probe usually resolves before React mounts; when it lands later, use
   * it only if nothing better has arrived (the SDK page or the cache).
   */
  useEffect(() => {
    if (stripLocale(window.location.pathname) !== '/') return;
    const onFirstPage = () => {
      const page = readFirstPageProbe();
      if (page) setPosts((current) => (current.length === 0 ? page : current));
    };
    window.addEventListener(FIRST_PAGE_EVENT, onFirstPage);
    return () => window.removeEventListener(FIRST_PAGE_EVENT, onFirstPage);
  }, []);

  /** Load the first page, replacing whatever is on screen. */
  const fetchPosts = useCallback(async (sort: PostSort = postSortRef.current) => {
    postSortRef.current = sort;
    postCursorRef.current = null;
    setPostsLoading(true);
    setPostsError(null);
    try {
      const page = await apiService.getPostPage({ sort, facet: postFacetRef.current });
      const nextPosts = page.posts;
      postCursorRef.current = page.cursor;
      setHasMorePosts(page.hasMore);

      if (nextPosts.length > 0) {
        setPosts(nextPosts);
        // Only the first page is cached. Caching an accumulated feed would
        // grow without bound and restore a scroll position nobody asked for.
        // Newest-first only: it is the order a fresh visit starts in, so the
        // cached rows seed the first paint without being reshuffled a moment later.
        if (!postFacetRef.current && sort === 'new') writeCachedData('feed', nextPosts);
      } else {
        const cachedPosts = postFacetRef.current
          ? null
          : readCachedData<Post[]>('feed') || readStaleCache<Post[]>('feed');
        if (cachedPosts && cachedPosts.length > 0) {
          setPosts(cachedPosts);
        } else {
          setPosts(nextPosts);
        }
      }
    } catch (error) {
      console.error('Failed to fetch posts:', error);
      const cachedPosts = readStaleCache<Post[]>('feed');
      if (cachedPosts && cachedPosts.length > 0) {
        // Stale content beats an error screen, but say so rather than passing
        // it off as fresh.
        setPosts(cachedPosts);
        setPostsError(t('feed_stale_cache'));
      } else {
        setPostsError(t('feed_load_failed'));
      }
    } finally {
      setPostsLoading(false);
    }
  }, [t]);

  fetchPostsRef.current = fetchPosts;

  /**
   * Append the next page.
   *
   * Ignored while a page is already in flight or the end has been reached, so
   * a scroll sentinel that fires repeatedly cannot queue duplicate requests.
   * A failure leaves the loaded pages alone and re-arms the button rather than
   * replacing the feed with an error.
   */
  const loadMorePosts = useCallback(async () => {
    if (loadingMoreRef.current || !postCursorRef.current) return;
    loadingMoreRef.current = true;
    setIsLoadingMorePosts(true);
    try {
      const page = await apiService.getPostPage({
        sort: postSortRef.current,
        facet: postFacetRef.current,
        cursor: postCursorRef.current,
      });
      postCursorRef.current = page.cursor;
      setHasMorePosts(page.hasMore);
      // De-duplicated on id: a post created between two page requests shifts
      // every later document by one, which would otherwise repeat a row.
      setPosts((previous) => {
        const seen = new Set(previous.map((post) => post.id));
        return [...previous, ...page.posts.filter((post) => !seen.has(post.id))];
      });
    } catch (error) {
      console.error('Failed to load more posts:', error);
      setPostsError(t('next_page_failed'));
    } finally {
      loadingMoreRef.current = false;
      setIsLoadingMorePosts(false);
    }
  }, [t]);

  const fetchVlogs = useCallback(async () => {
    try {
      const nextVlogs = await apiService.getVlogs();
      if (nextVlogs.length > 0) {
        setVlogs(nextVlogs);
        writeCachedData('vlogs', nextVlogs);
      } else {
        const cachedVlogs = readCachedData<VlogEntry[]>('vlogs') || readStaleCache<VlogEntry[]>('vlogs');
        if (cachedVlogs && cachedVlogs.length > 0) {
          setVlogs(cachedVlogs);
        } else {
          setVlogs(nextVlogs);
        }
      }
    } catch (error) {
      console.error('Failed to fetch vlogs:', error);
      const cachedVlogs = readStaleCache<VlogEntry[]>('vlogs');
      if (cachedVlogs) setVlogs(cachedVlogs);
    }
  }, []);

  const fetchMeetRooms = useCallback(async () => {
    try {
      const nextMeetRooms = await apiService.getMeetRooms();
      if (nextMeetRooms.length > 0) {
        setMeetRooms(nextMeetRooms);
        writeCachedData('meetRooms', nextMeetRooms);
      } else {
        const cachedMeetRooms = readCachedData<MeetRoomData[]>('meetRooms') || readStaleCache<MeetRoomData[]>('meetRooms');
        if (cachedMeetRooms && cachedMeetRooms.length > 0) {
          setMeetRooms(cachedMeetRooms);
        } else {
          setMeetRooms(nextMeetRooms);
        }
      }
    } catch (error) {
      console.error('Failed to fetch meet rooms:', error);
      const cachedMeetRooms = readStaleCache<MeetRoomData[]>('meetRooms');
      if (cachedMeetRooms) setMeetRooms(cachedMeetRooms);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      /**
       * Everything here runs inside a `finally`.
       *
       * `getDoc` used to be awaited bare: one rejected profile read — a flaky
       * connection, a rules change, an offline reload — meant `setLoading(false)`
       * was never reached, and App.tsx's full-screen "Initializing System"
       * spinner stayed up forever with no error and no way out but a hard
       * reload, which reproduced it.
       */
      try {
        writeAuthHint(Boolean(user));
        if (!user) {
          setCurrentUser(null);
          return;
        }

        // The identity Firebase Auth already gave us. Enough to render the app
        // even if the profile document is unreachable.
        const fallbackUser: User = {
          id: user.uid,
          name: user.displayName || 'Pilot',
          avatar: user.photoURL || '',
          email: user.email || '',
          reputation: 0,
          isAdmin: false,
          role: 'pilot',
          createdAt: new Date().toISOString(),
        };

        try {
          const userDocSnap = await getDoc(doc(db, 'users', user.uid));
          setCurrentUser(userDocSnap.exists()
            ? ({ id: user.uid, ...userDocSnap.data() } as User)
            : fallbackUser);
        } catch (profileError) {
          console.error('Failed to load profile, continuing with auth identity:', profileError);
          setCurrentUser(fallbackUser);
        }
      } catch (authError) {
        console.error('Auth state handling failed:', authError);
        setCurrentUser(null);
      } finally {
        setLoading(false);
      }
    }, (observerError) => {
      // The observer can error INSTEAD of emitting — blocked IndexedDB in a
      // private window, a persistence-init failure. Without this the `next`
      // callback never runs, nothing reaches the finally above, and the splash
      // screen hangs exactly as it did before the try/catch was added.
      console.error('Auth observer error:', observerError);
      setCurrentUser(null);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    // Posts only. `fetchVlogs`/`fetchMeetRooms` used to run here too, so every
    // visitor who never opened /vlogs or /meet still paid for two full
    // collection scans on every cold load. Those routes are lazy and now fetch
    // their own data on mount.
    fetchPosts();
  }, [fetchPosts]);

  useEffect(() => {
    if (!currentUser) {
      setNotifications([]);
      return;
    }

    const q = query(
      collection(db, 'notifications'),
      where('recipientId', '==', currentUser.id),
      orderBy('createdAt', 'desc'),
      // Unbounded before: a long-tenured user streamed their entire history on
      // every boot and held a realtime listener over all of it.
      limit(NOTIFICATION_LIMIT),
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      setNotifications(snapshot.docs.map((document) => ({ id: document.id, ...document.data() })) as NotificationType[]);
    }, (error) => {
      console.error('Notification listener error:', error);
    });

    return () => unsubscribe();
    // Keyed on the id, not the object: App.tsx mints a new `currentUser`
    // reference on every bookmark toggle, which used to tear this listener down
    // and rebuild it each time. The rule cannot see that the id is the only
    // part of `currentUser` this effect reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id]);

  return {
    currentUser,
    setCurrentUser,
    posts,
    setPosts,
    notifications,
    setNotifications,
    vlogs,
    setVlogs,
    meetRooms,
    setMeetRooms,
    loading,
    authPending: loading,
    authHint,
    postsLoading,
    postsError,
    refetchPosts: fetchPosts,
    isOffline,
    fetchPosts,
    postSort,
    setPostSort,
    setPostFacet,
    loadMorePosts,
    hasMorePosts,
    isLoadingMorePosts,
    fetchVlogs,
    fetchMeetRooms,
  };
};
