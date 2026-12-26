// runtime: Node.js 22
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated, onDocumentDeleted, onDocumentWritten } = require('firebase-functions/v2/firestore');
const { defineSecret } = require('firebase-functions/params');
const { GoogleGenAI } = require('@google/genai');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { POST_ID, NEIGHBOURS_EACH_SIDE, LATEST_LINKED, linkedPosts, renderPostShell, templateHost, parsePostPath, shellPath } = require('./postMeta');
const { renderPostsSitemap } = require('./postsSitemap');
const learn = require('./reputation/learn');
const fly = require('./reputation/fly');
const trade = require('./reputation/trade');
const moderation = require('./reputation/moderation');
const recent = require('./reputation/recent');
const phone = require('./reputation/phone');
const rsvp = require('./fly/rsvp');
const spotGeo = require('./fly/spotGeo');
const qa = require('./reputation/qa');
const deals = require('./trade/deals');
const listings = require('./trade/listings');
const photos = require('./trade/photos');
const postThumbs = require('./postThumbs');
const threads = require('./trade/threads');
const reports = require('./trade/reports');
const { onObjectFinalized } = require('firebase-functions/v2/storage');
const { getStorage } = require('firebase-admin/storage');
const { getAuth } = require('firebase-admin/auth');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { TELEMETRY, clampRating, applyRating } = require('./rating');
const { accountUid } = require('./accountUid');

initializeApp();
const db = getFirestore();

const geminiApiKey = defineSecret('GEMINI_API_KEY');

const GEMINI_MODEL = 'gemini-3.6-flash';

/**
 * One client per warm instance. The secret is only readable inside a request,
 * so the client is built on first use rather than at module load.
 */
let geminiClient = null;
const getGemini = (apiKey) => {
  if (!geminiClient) geminiClient = new GoogleGenAI({ apiKey });
  return geminiClient;
};

/**
 * @google/genai replaced the deprecated @google/generative-ai. `text` is
 * undefined (not '') for an empty or blocked candidate, so callers' `||` /
 * parseJson fallbacks still apply.
 */
const generateText = async (ai, prompt, { json = false } = {}) => {
  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    ...(json ? { config: { responseMimeType: 'application/json' } } : {}),
  });
  return response.text;
};

const parseJson = (text, fallback) => {
  try {
    return JSON.parse(text || '{}');
  } catch {
    return fallback;
  }
};

/**
 * Caps on everything a caller controls.
 *
 * `checkZoneWithAI` and `checkRestrictedZone` used to be reachable without
 * authentication, with `cors: true` and an uncapped `query` interpolated
 * straight into the prompt — which is a free, internet-facing Gemini endpoint
 * billed to this project. Given docs/security-incident-2026-07.md, that is the
 * same failure mode as the incident, through a different door.
 *
 * Every action now requires a signed-in caller, every free-text field is
 * truncated, and each account gets a daily budget. `maxInstances` bounds the
 * worst case even if all of that is somehow defeated.
 */
const GEMINI_ACTIONS = new Set(['analyzePost', 'checkZoneWithAI', 'translateText', 'checkRestrictedZone']);

const GEMINI_LIMITS = {
  title: 200,
  content: 4000,
  text: 2000,
  query: 500,
  callsPerDay: 60,
};

/** Truncate rather than reject: a long post should still be analysable. */
const capText = (value, max) => String(value ?? '').slice(0, max);

const assertCoordinate = (value, name) => {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) > 180) {
    throw new HttpsError('invalid-argument', `Invalid ${name}.`);
  }
  return number;
};

/**
 * One transactional counter per user per UTC day.
 *
 * Fails open on an unexpected error: a broken quota check must not take the
 * feature down, and `maxInstances` still bounds the blast radius.
 */
const assertGeminiQuota = async (uid) => {
  const day = new Date().toISOString().slice(0, 10);
  const ref = db.doc(`aiUsage/${uid}_${day}`);
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const used = snap.exists ? Number(snap.get('calls')) || 0 : 0;
      if (used >= GEMINI_LIMITS.callsPerDay) {
        throw new HttpsError('resource-exhausted', 'დღიური ლიმიტი ამოიწურა. სცადე ხვალ.');
      }
      tx.set(ref, {
        calls: used + 1,
        day,
        uid,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error('AI quota check failed, allowing the call:', error);
  }
};

exports.geminiProxy = onCall(
  {
    secrets: [geminiApiKey],
    region: 'us-central1',
    cors: true,
    maxInstances: 10,
  },
  async (request) => {
    const { action, payload = {} } = request.data || {};
    if (!action) {
      throw new HttpsError('invalid-argument', 'Missing action.');
    }

    const uid = accountUid(request);
    if (!uid) {
      throw new HttpsError('unauthenticated', 'შესასვლელად გაიარე ავტორიზაცია.');
    }

    // Validate the action before spending the caller's daily budget on it.
    if (!GEMINI_ACTIONS.has(action)) {
      throw new HttpsError('invalid-argument', `Unknown action: ${action}`);
    }

    await assertGeminiQuota(uid);

    const ai = getGemini(geminiApiKey.value());
    const langLabel = payload.language === 'en' ? 'English' : 'Georgian';

    switch (action) {
      case 'analyzePost': {
        const title = capText(payload.title, GEMINI_LIMITS.title);
        const content = capText(payload.content, GEMINI_LIMITS.content);
        const prompt = `Analyze this drone community post.\nTitle: "${title}"\nContent: "${content}"\nReturn JSON with suggestedCategory, suggestedSubCategory, tags (max 5), summary in ${langLabel} (max 100 chars).`;
        return { result: parseJson(await generateText(ai, prompt, { json: true }), { suggestedCategory: 'general', suggestedSubCategory: '', tags: [], summary: '' }) };
      }

      case 'checkZoneWithAI': {
        const lat = assertCoordinate(payload.lat, 'lat');
        const lng = assertCoordinate(payload.lng, 'lng');
        const prompt = `I am a drone pilot in Georgia. Coordinates: ${lat}, ${lng}. Return JSON: {"status":"RESTRICTED"|"CAUTION"|"CLEAR","message":"${langLabel} max 20 words"}`;
        return { result: parseJson(await generateText(ai, prompt, { json: true }), { status: 'CAUTION', message: 'ai_check_failed' }) };
      }

      case 'translateText': {
        const text = capText(payload.text, GEMINI_LIMITS.text);
        const prompt = `Translate to English (if Georgian) or Georgian (if English), drone pilot slang ok: "${text}"`;
        return { result: (await generateText(ai, prompt)) || text };
      }

      case 'checkRestrictedZone': {
        const query = capText(payload.query, GEMINI_LIMITS.query);
        const prompt = `Drone pilot in Georgia asks about: "${query}". Return JSON status RESTRICTED|CAUTION|CLEAR and ${langLabel} message max 20 words.`;
        return { result: parseJson(await generateText(ai, prompt, { json: true }), { status: 'CAUTION', message: 'ai_check_failed' }) };
      }

      default:
        throw new HttpsError('invalid-argument', `Unknown action: ${action}`);
    }
  }
);

// =============================================================================
// TELEMETRY — post ratings (UTILITY / SKILL / VISION); logic in rating.js
// =============================================================================
/**
 * Record (or replace) one user's rating of one post.
 *
 * Idempotent per user: re-rating applies the delta between the old and new
 * values rather than adding a second vote, so `count` only ever counts distinct
 * raters. The whole thing is one Firestore transaction — concurrent raters
 * cannot interleave and lose an increment.
 */
// Named ratePostV2, not ratePost: the original name is wedged in Cloud
// Functions — `gcloud functions describe` returns 404 and `list` does not show
// it, yet every create returns 409 "already exists". A stuck name is cheaper to
// abandon than to fight; keep this name and do not resurrect the old one.
exports.ratePostV2 = onCall({ region: 'us-central1', cors: true }, async (request) => {
  const uid = accountUid(request);
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Sign in to rate a post.');
  }

  const { postId, utility, skill, vision } = request.data || {};
  if (typeof postId !== 'string' || !postId || postId.length > 200 || postId.includes('/')) {
    throw new HttpsError('invalid-argument', 'A valid postId is required.');
  }

  const next = {
    utility: clampRating(utility),
    skill: clampRating(skill),
    vision: clampRating(vision),
  };

  return applyRating(db, uid, postId, next);
});

/**
 * Keep `posts/{postId}.commentsCount` truthful.
 *
 * The client cannot maintain this. `firestore.rules` only lets a post's own
 * author update the post, and a commenter is usually somebody else — so the
 * count was incremented in React state alone and never written anywhere. A post
 * with forty comments showed no badge the moment the tab reloaded.
 *
 * Same ownership model as `ratePostV2`: the server owns the aggregate, clients
 * only ever write the underlying documents.
 */
const COMMENT_COUNT_PATH = 'posts/{postId}/comments/{commentId}';

/**
 * Firestore triggers must sit in the DATABASE's region, not the region the
 * callables happen to use.
 *
 * This database is in europe-west1. Deploying these two to us-central1 (copied
 * from the callables above) still works, but every comment write takes a
 * transatlantic Eventarc hop before the counter is touched — latency on each
 * write plus cross-region egress, for a function that only does an increment.
 *
 * The callables stay in us-central1 deliberately: they are invoked directly by
 * the browser, so their region is a client-latency decision, not a database one,
 * and moving them would change their URLs.
 */
const FIRESTORE_REGION = 'europe-west1';
const commentCountOptions = { document: COMMENT_COUNT_PATH, region: FIRESTORE_REGION };

const adjustCommentCount = async (postId, delta) => {
  if (!postId) return;
  try {
    await db.doc(`posts/${postId}`).update({
      commentsCount: FieldValue.increment(delta),
    });
  } catch (error) {
    // A deleted post takes its comment subcollection with it, so the delete
    // trigger routinely fires for a document that no longer exists. That is
    // expected, not a failure worth retrying.
    if (error && error.code === 5) return;
    console.error(`Failed to adjust commentsCount for ${postId}:`, error);
    throw error;
  }
};

// =============================================================================
// REPUTATION — LEARN (functions/reputation/learn.js holds the logic and tests)
// =============================================================================
// builds/{id}: +1 while published + public + ≥3 parts + ≥1 photo, −1 when that
// stops being true. droneBuilds (the old hangar) is retired by
// scripts/migrate-learn.mjs and no longer counted.
exports.onLearnBuildWritten = onDocumentWritten({ document: 'builds/{buildId}', region: FIRESTORE_REGION }, (event) =>
  learn.syncBuild(db, event.params.buildId));

// =============================================================================
// TRADE — deals (functions/trade/dealMachine.js + deals.js)
// =============================================================================
exports.dealAction = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { action, listingId, dealId } = request.data || {};
  if (typeof action !== 'string') throw new HttpsError('invalid-argument', 'action is required.');
  return deals.dealAction(db, { uid, action, listingId, dealId });
});

// TRADE — listings (functions/trade/listings.js). Clients never write listings.
exports.saveListing = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { listingId, fields, declaration } = request.data || {};
  if (listingId !== undefined && listingId !== null && (typeof listingId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(listingId))) {
    throw new HttpsError('invalid-argument', 'bad-listingId');
  }
  return listings.saveListing(db, { uid, listingId: listingId || null, fields, declaration });
});

exports.listingAction = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { listingId, action } = request.data || {};
  if (typeof listingId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(listingId)) throw new HttpsError('invalid-argument', 'bad-listingId');
  return listings.listingAction(db, { uid, listingId, action });
});

// Listing photos: strip EXIF/GPS, resize, WebP; the original is deleted
// (functions/trade/photos.js). Runs in the bucket's default region.
exports.onListingPhotoUploaded = onObjectFinalized({ memory: '1GiB', timeoutSeconds: 120 }, (event) => {
  if (!photos.INBOX.test(event.data.name || '')) return null;
  return photos.handleListingUpload(db, getStorage().bucket(event.data.bucket), event.data);
});

// Feed thumbnails: posts/{name} → posts/thumbs/{name}.webp (functions/postThumbs.js).
// Same bucket trigger region as onListingPhotoUploaded; each ignores the other's paths.
exports.onPostImageUploaded = onObjectFinalized({ memory: '512MiB', timeoutSeconds: 60 }, (event) => {
  if (!postThumbs.POST_IMAGE.test(event.data.name || '')) return null;
  return postThumbs.handlePostImage(getStorage().bucket(event.data.bucket), event.data);
});

exports.removeListingPhoto = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { listingId, index } = request.data || {};
  if (typeof listingId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(listingId)) throw new HttpsError('invalid-argument', 'bad-listingId');
  return photos.removeListingPhoto(db, getStorage().bucket(), { uid, listingId, index: Number(index) });
});

// Threads (functions/trade/threads.js)
exports.startThread = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { listingId, body } = request.data || {};
  return threads.startThread(db, { uid, listingId, body });
});

exports.onThreadMessageCreated = onDocumentCreated(
  { document: 'threads/{threadId}/messages/{messageId}', region: FIRESTORE_REGION },
  (event) => threads.fanOutMessage(db, event.params),
);

// Reports: ≥3 distinct reports hide a listing until a moderator decides.
exports.onReportCreated = onDocumentCreated({ document: 'reports/{reportId}', region: FIRESTORE_REGION }, (event) =>
  reports.onReportCreated(db, event.params.reportId));

exports.moderateListing = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { listingId, action } = request.data || {};
  if (typeof listingId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(listingId)) throw new HttpsError('invalid-argument', 'bad-listingId');
  return reports.moderateListing(db, { callerUid: uid, callerIsModerator: request.auth.token.moderator === true, listingId, action });
});

exports.expireListings = onSchedule(
  { schedule: 'every 60 minutes', timeZone: 'Asia/Tbilisi', region: FIRESTORE_REGION, timeoutSeconds: 300 },
  async () => { console.log('expireListings', await listings.expireListings(db)); },
);

// =============================================================================
// LEARN — Q&A (functions/reputation/qa.js)
// =============================================================================
exports.acceptAnswer = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { questionId, answerId } = request.data || {};
  return qa.acceptAnswer(db, {
    questionId: qa.assertId(questionId, 'question'),
    answerId: answerId === null || answerId === undefined ? null : qa.assertId(answerId, 'answer'),
    callerUid: uid,
  });
});

exports.voteAnswer = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { questionId, answerId, value } = request.data || {};
  return qa.voteAnswer(db, {
    questionId: qa.assertId(questionId, 'question'), answerId: qa.assertId(answerId, 'answer'), voterUid: uid, value: Number(value),
  });
});

const answerDoc = { document: 'questions/{questionId}/answers/{answerId}', region: FIRESTORE_REGION };
exports.onAnswerCreated = onDocumentCreated(answerDoc, (event) => qa.recountAnswers(db, event.params.questionId));
exports.onAnswerDeleted = onDocumentDeleted(answerDoc, async (event) => {
  await qa.releaseAcceptedOnDelete(db, event.params);
  await qa.recountAnswers(db, event.params.questionId);
});
exports.onQuestionDeleted = onDocumentDeleted({ document: 'questions/{questionId}', region: FIRESTORE_REGION }, (event) =>
  qa.releaseAcceptedOnDelete(db, { questionId: event.params.questionId, answerId: null }));

// =============================================================================
// REPUTATION — FLY (functions/reputation/fly.js)
// =============================================================================
const assertEventId = (value) => {
  if (typeof value !== 'string' || !value || value.length > 200 || value.includes('/')) {
    throw new HttpsError('invalid-argument', 'A valid eventId is required.');
  }
  return value;
};

/** A pilot checks in at the event's spot, inside the event's time window. */
exports.checkInToEvent = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to check in.');
  const { eventId, lat, lng } = request.data || {};
  return fly.checkIn(db, {
    eventId: assertEventId(eventId),
    attendeeUid: uid,
    callerUid: uid,
    method: 'geo',
    position: { lat: Number(lat), lng: Number(lng) },
  });
});

/** The organiser confirms that a pilot attended. */
// RSVP with capacity and waitlist (functions/fly/rsvp.js). The client never
// writes rsvps/*: the transaction is what keeps `going` ≤ capacity.
exports.rsvpToEvent = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to RSVP.');
  const { eventId, going } = request.data || {};
  if (typeof going !== 'boolean') throw new HttpsError('invalid-argument', 'going must be a boolean.');
  return rsvp.setRsvp(db, { eventId: assertEventId(eventId), uid, going });
});

exports.confirmAttendance = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to confirm attendance.');
  const { eventId, attendeeUid } = request.data || {};
  if (typeof attendeeUid !== 'string' || !attendeeUid || attendeeUid.length > 128 || attendeeUid.includes('/')) {
    throw new HttpsError('invalid-argument', 'A valid attendeeUid is required.');
  }
  return fly.checkIn(db, { eventId: assertEventId(eventId), attendeeUid, callerUid: uid, method: 'host' });
});

// Server-owned geohash for viewport queries (functions/fly/spotGeo.js).
exports.onSpotWritten = onDocumentWritten({ document: 'spots/{spotId}', region: FIRESTORE_REGION }, (event) =>
  spotGeo.syncSpotGeohash(db, event.params.spotId, event.data && event.data.after.exists ? event.data.after.data() : undefined),
);

// Close a flight. The host may do it once it has started; the hourly job closes
// the rest after the check-in window. Either way `eventsHosted` moves only for a
// completed flight with enough verified check-ins (functions/reputation/fly.js).
exports.completeEvent = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { eventId } = request.data || {};
  return fly.completeEvent(db, { eventId: assertEventId(eventId), callerUid: uid });
});

exports.completeFinishedEvents = onSchedule(
  { schedule: 'every 60 minutes', timeZone: 'Asia/Tbilisi', region: FIRESTORE_REGION, timeoutSeconds: 300 },
  async () => {
    const result = await fly.completeFinishedEvents(db);
    console.log('completeFinishedEvents', result);
  },
);

// =============================================================================
// REPUTATION — TRADE (functions/reputation/trade.js)
// =============================================================================
// Re-fires on its own completion write; both steps are idempotent, so the
// second run is a no-op and the chain ends there.
exports.onDealWritten = onDocumentWritten({ document: 'deals/{dealId}', region: FIRESTORE_REGION }, (event) => {
  if (!event.data || !event.data.after.exists) return null;
  return trade.onDealWritten(db, event.params.dealId);
});

exports.onReviewCreated = onDocumentCreated({ document: 'reviews/{reviewId}', region: FIRESTORE_REGION }, (event) =>
  trade.countReview(db, event.params.reviewId));

// =============================================================================
// TRUST LEVEL 1 — verified phone (functions/reputation/phone.js)
// =============================================================================
exports.confirmPhoneVerification = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  return phone.confirmPhoneVerification(db, getAuth(), uid);
});

// =============================================================================
// MODERATION (functions/reputation/moderation.js)
// =============================================================================
exports.moderateUser = onCall({ region: 'us-central1', cors: true }, (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in.');
  const { action, targetUid, reason } = request.data || {};
  return moderation.moderate(db, {
    callerUid: uid,
    callerIsModerator: request.auth.token.moderator === true,
    action,
    targetUid,
    reason,
  });
});

// =============================================================================
// REPUTATION — last 12 months (functions/reputation/recent.js)
// =============================================================================
exports.recomputeRecentReputation = onSchedule(
  { schedule: 'every day 03:30', timeZone: 'Asia/Tbilisi', region: FIRESTORE_REGION, timeoutSeconds: 540 },
  async () => {
    const result = await recent.recomputeRecent(db);
    console.log('recomputeRecentReputation', result);
  },
);

exports.onCommentCreated = onDocumentCreated(commentCountOptions, (event) =>
  adjustCommentCount(event.params.postId, 1));

exports.onCommentDeleted = onDocumentDeleted(commentCountOptions, (event) =>
  adjustCommentCount(event.params.postId, -1));

// =============================================================================
// POST LINK PREVIEWS — Hosting rewrites /post/** and /en/post/** here (see postMeta.js)
// =============================================================================

const fetchShell = async (host, language) => {
  const res = await fetch(`https://${host}${shellPath(language)}`, { headers: { 'cache-control': 'no-cache' } });
  if (!res.ok) throw new Error(`shell ${host} ${res.status}`);
  return res.text();
};

/**
 * Posts a function-rendered post links to (see `linkedPosts` in postMeta.js):
 * its neighbours in time, then the latest posts. Best effort: a failed query
 * only costs its links, never the page.
 */
const postsToLink = async (postId, createdAt) => {
  const query = async (build, label) => {
    try {
      const snap = await build(db.collection('posts')).select('title', 'content').get();
      return snap.docs
        .map((doc) => ({ id: doc.id, title: doc.get('title'), content: doc.get('content') }))
        .filter((post) => String(post.title || '').trim() || String(post.content || '').trim());
    } catch (error) {
      console.error(`postMeta: ${label} posts query failed`, error);
      return [];
    }
  };
  const hasDate = createdAt != null && createdAt !== '';
  const [newer, older, latest] = await Promise.all([
    hasDate ? query((posts) => posts.where('createdAt', '>', createdAt).orderBy('createdAt', 'asc').limit(NEIGHBOURS_EACH_SIDE), 'newer') : [],
    hasDate ? query((posts) => posts.where('createdAt', '<', createdAt).orderBy('createdAt', 'desc').limit(NEIGHBOURS_EACH_SIDE), 'older') : [],
    // One extra, so the post itself can be skipped.
    query((posts) => posts.orderBy('createdAt', 'desc').limit(LATEST_LINKED + 1), 'latest'),
  ]);
  return linkedPosts({ newer, older, latest }, postId);
};

exports.postMeta = onRequest({ region: FIRESTORE_REGION, maxInstances: 10 }, async (req, res) => {
  const host = templateHost(req.get('x-forwarded-host'));
  // /post/<id>[/...] or /en/post/<id>[/...]
  const { language, postId } = parsePostPath(req.path);

  let template;
  try {
    template = await fetchShell(host, language);
  } catch (error) {
    console.error('postMeta: shell fetch failed', error);
    try {
      template = await fetchShell('dronehub.ge', language);
    } catch {
      res.status(503).set('Retry-After', '30').send('Service temporarily unavailable');
      return;
    }
  }

  // index.html is served no-cache so a deploy reaches deep links at once; a
  // short shared cache keeps that promise while absorbing crawler bursts.
  res.set('Cache-Control', 'public, max-age=0, s-maxage=60');
  res.type('html');

  if (!POST_ID.test(postId)) {
    res.status(404).send(renderPostShell(template, postId, null));
    return;
  }

  let snapshot;
  try {
    snapshot = await db.doc(`posts/${postId}`).get();
  } catch (error) {
    // A failed read is not evidence the post is gone: serve the plain shell
    // and let the SPA try, rather than tell crawlers to drop the URL.
    console.error(`postMeta: read failed for ${postId}`, error);
    res.set('Cache-Control', 'no-store').status(200).send(template);
    return;
  }

  // A document with neither title nor content is not a post: rating fields
  // left behind by a deleted one. The app shows NotFound for it too.
  const stored = snapshot.exists ? snapshot.data() : null;
  if (!stored || !(String(stored.title || '').trim() || String(stored.content || '').trim())) {
    res.status(404).send(renderPostShell(template, postId, null));
    return;
  }
  const data = snapshot.data();
  const others = await postsToLink(postId, data.createdAt);
  res.status(200).send(renderPostShell(template, postId, {
    ...data,
    // Timestamps -> Dates for the structured data; updateTime is the document's.
    createdAt: typeof data.createdAt?.toDate === 'function' ? data.createdAt.toDate() : data.createdAt,
    updatedAt: snapshot.updateTime?.toDate?.(),
  }, { others, language }));
});

// =============================================================================
// LIVE POSTS SITEMAP — Hosting rewrites /sitemap-posts.xml here (see postsSitemap.js)
// =============================================================================

exports.postsSitemap = onRequest({ region: FIRESTORE_REGION, maxInstances: 5 }, async (req, res) => {
  let snap;
  try {
    snap = await db.collection('posts').select('title', 'content', 'image').get();
  } catch (error) {
    // A 503 tells crawlers to come back; an empty sitemap would tell them nothing exists.
    console.error('postsSitemap: posts read failed', error);
    res.set('Retry-After', '300').status(503).send('Service temporarily unavailable');
    return;
  }
  const posts = snap.docs.map((doc) => ({
    id: doc.id,
    title: doc.get('title'),
    content: doc.get('content'),
    image: doc.get('image'),
    updatedAt: doc.updateTime?.toDate?.(),
  }));
  // An hour at the CDN: a new post is listed within the hour, and crawler
  // bursts cost one Firestore read of the collection per hour.
  res.set('Cache-Control', 'public, max-age=0, s-maxage=3600');
  res.type('application/xml; charset=utf-8');
  res.status(200).send(renderPostsSitemap(posts, POST_ID));
});

// =============================================================================
// BACKFILL — one-off maintenance, admin only
// =============================================================================
//
// Temporary. Delete this export and redeploy once the dry run reports nothing
// left to write. It exists because the two jobs below are impossible from a
// browser by design: `facets` is not in the posts update allowlist, and
// `telemetryScore` is refused outright.
//
// FACETS — mirrors buildFacets() in src/utils/facets.ts. Change one, change the
// other; src/utils/facets.mirror.test.ts fails the build if they drift.
const buildFacets = ({ category, subCategory, tags }) => {
  const seen = new Set();
  for (const part of [category, subCategory, ...(Array.isArray(tags) ? tags : [])]) {
    if (typeof part !== 'string') continue;
    const normalised = part.trim().toLowerCase();
    if (normalised) seen.add(normalised);
  }
  return [...seen];
};

const sameFacets = (a, b) =>
  Array.isArray(a) && a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * Adds `facets` and a neutral `telemetryScore` to posts written before either
 * existed.
 *
 * Idempotent: a second run reports zero writes. Always `dryRun` first — the
 * counts it returns are what the real run will do.
 */
exports.backfillPosts = onCall({ region: 'us-central1', cors: true }, async (request) => {
  const uid = accountUid(request);
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');

  const caller = await db.doc(`users/${uid}`).get();
  const profile = caller.exists ? caller.data() : null;
  if (!profile || (profile.isAdmin !== true && profile.role !== 'admin')) {
    throw new HttpsError('permission-denied', 'Admins only.');
  }

  const dryRun = request.data && request.data.dryRun !== false;
  const snapshot = await db.collection('posts').get();

  const pending = [];
  for (const document of snapshot.docs) {
    const post = document.data();
    const update = {};

    const facets = buildFacets(post);
    if (!sameFacets(post.facets, facets)) update.facets = facets;

    // Only seed a score where there is none. A post that has been rated owns a
    // real score, and overwriting it with the prior would discard every vote.
    if (typeof post.telemetryScore !== 'number') {
      update.telemetryScore = TELEMETRY.PRIOR_MEAN;
    }

    // A `serverTimestamp()` sentinel that was copied into a plain object before
    // the write reached Firestore is stored as `{ _methodName: 'serverTimestamp' }`
    // — a map, not a date. Such a post reads as "just now" forever, and because
    // Firestore sorts a map after a timestamp it is pinned to the top of a
    // `createdAt desc` feed.
    //
    // The document's own `createTime` is the real answer: the server recorded it
    // at the moment of the write, so nothing has to be guessed.
    const createdAt = post.createdAt;
    const isUnresolvedSentinel =
      createdAt && typeof createdAt === 'object' && !createdAt.toDate &&
      createdAt._methodName === 'serverTimestamp';
    //
    // Deliberately NOT repairing a document that has no `createdAt` at all.
    // Firestore's orderBy skips those, so they are invisible to every feed
    // query — and the only two in this collection are empty January leftovers
    // with no title, content or author. Giving them a date would put two blank
    // cards on the front page, which is a defect this does not currently have.
    if (isUnresolvedSentinel) {
      update.createdAt = document.createTime;
    }

    if (Object.keys(update).length > 0) pending.push({ ref: document.ref, update });
  }

  if (!dryRun) {
    // Firestore caps a batch at 500 writes.
    for (let index = 0; index < pending.length; index += 400) {
      const batch = db.batch();
      for (const { ref, update } of pending.slice(index, index + 400)) {
        batch.update(ref, update);
      }
      await batch.commit();
    }
  }

  return {
    dryRun,
    scanned: snapshot.size,
    toWrite: pending.length,
    facetsAdded: pending.filter((item) => item.update.facets !== undefined).length,
    scoresSeeded: pending.filter((item) => item.update.telemetryScore !== undefined).length,
    datesRepaired: pending.filter((item) => item.update.createdAt !== undefined).length,
  };
});
