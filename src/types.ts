import type { TimestampLike } from './utils/dates';

// =====================
// 1. მომხმარებელი (User)
// =====================
export interface SocialLinks {
  instagram?: string;
  youtube?: string;
  facebook?: string;
  tiktok?: string;
  website?: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  avatar: string;
  reputation: number;
  role?: 'admin' | 'moderator' | 'pilot';
  bio?: string;
  isVerified?: boolean;
  coverImage?: string;
  banner?: string;
  followers?: string[];
  following?: string[];
  followersCount?: number;
  followingCount?: number;
  lastSeen?: TimestampLike;
  createdAt?: TimestampLike;
  isAdmin?: boolean;
  location?: string;
  gear?: string[];
  savedPosts?: string[]; // <--- უბრალოდ დაამატეთ ეს ხაზი
  isBanned?: boolean; 
  
  // FPV Profile
  droneSetup?: string;
  favoriteSpot?: string;
  experienceLevel?: 'beginner' | 'intermediate' | 'pro' | 'experienced' | ''; 
  droneInterests?: string[];
  socialLinks?: SocialLinks;

  // Pilot reputation — see src/config/reputation.ts
  /** Coarse area id (REPUTATION.regions); never an address. */
  region?: string;
  disciplines?: string[];
  radio?: { model?: string; protocol?: string };
  /** Server-only (Cloud Functions). */
  stats?: ReputationStats;
  /** Server-only. 0 new · 1 phone-verified (not yet offered) · 2 verified check-ins · 3 moderator. */
  trustLevel?: number;
  /** Server-written by confirmPhoneVerification; the number itself stays in Firebase Auth. */
  phoneVerified?: boolean;
  /** Server-only. Public neutral flag; the reason is moderator-only. */
  restricted?: boolean;
}

export interface FlyStats { checkIns?: number; eventsHosted?: number }
export interface LearnStats { builds?: number; postScoreAvg?: number | null; postScoreCount?: number; acceptedAnswers?: number }
export interface TradeStats { dealsConfirmed?: number; reviewAvg?: number | null; reviewCount?: number }

export interface ReputationStats {
  fly?: FlyStats & { last12m?: FlyStats };
  learn?: LearnStats & { last12m?: LearnStats };
  trade?: TradeStats & { last12m?: TradeStats };
}

// =====================
// 2. კატეგორიები (Categories)
// =====================
export type CategoryID = string; 
export type SubCategoryID = string;
export type CategoryGroup = 'community' | 'official' | 'marketplace' | 'resources';

export interface Category {
  id: string;
  name: string;
  /** Translation key for `name`; falls back to `name` when absent. */
  nameKey?: string;
  icon: string;
  description: string;
  /** Translation key for `description`; falls back to `description` when absent. */
  descriptionKey?: string;
  memberCount?: number; // Legacy support
  membersCount?: number; 
  onlineCount?: number;
  coverImage?: string;
  banner?: string;
  subCategories?: { id: string; label: string; items?: string[] }[] | string[]; 
  slug?: string;
  label?: string; 
  group?: CategoryGroup;
}

// =====================
// 3. პოსტები (Posts & Comments)
// =====================

// ✅ რეიტინგის სტრუქტურა
/** Running sums of every rating, plus how many people rated. Never averages. */
export interface PostRatings {
  utility: number;
  skill: number;
  vision: number;
  count: number;
}

/** One user's own rating of one post, as stored in posts/{id}/votes/{uid}. */
export interface PostTelemetryVote {
  utility: number;
  skill: number;
  vision: number;
}

export interface Comment {
  id: string;
  author: string;
  authorId: string;
  authorReputation?: number;
  avatar: string;
  text: string;
  timestamp: string;
  votes: number;
  parentId?: string | null;
  replies?: Comment[];
  createdAt?: TimestampLike;
  /** Set by `updateCommentInFirestore`; absent on comments never edited. */
  editedAt?: unknown;
  likes: number;       // ✅ აი ეს ველი აკლდა
  authorName?: string;    
  authorAvatar?: string;
  postId: string;
}

/** A post's title and body in another language. */
export interface PostTranslation {
  title: string;
  content: string;
  summary?: string;
}

export interface Post {
  id: string;
  author: string;
  authorId: string;
  authorReputation: number; 
  avatar: string;
  title: string;
  content: string;
  image?: string;
  /** Intrinsic size of `image`, persisted at upload time so the layout can be
   *  reserved before the bytes arrive (prevents cumulative layout shift). */
  imageWidth?: number;
  imageHeight?: number;
  category: string;
  tags: string[];
  /**
   * Lowercased union of `category`, `subCategory` and `tags`, written by
   * {@link buildFacets} at creation. The feed queries this with
   * `array-contains`; nothing should read it for display.
   *
   * Optional because documents created before the field existed may not carry
   * it until the backfill has run over them.
   */
  facets?: string[];
  votes: number; 
  userVote?: 'up' | 'down' | null;
  commentsCount: number;
  sharesCount?: number;
  views?: number;
  createdAt: TimestampLike;
  /**
   * `timestamp` used to be declared here as an optional pre-formatted string.
   * Nothing ever wrote it — `addPost` does not — so every reader fell through
   * to a "just now" default and old posts claimed to be new. Removed so the
   * field cannot be reached for again; `createdAt` is the only source.
   */
  /** Bayesian-shrunk 0-100 rating, written by the ratePost function. Sort key. */
  telemetryScore?: number;
  comments?: Comment[];
  authorAvatar?: string;
  // ✅ ტელემეტრიული რეიტინგი
  telemetry?: PostRatings;
  
  // Marketplace Fields
  price?: string;
  brand?: string;
  location?: string;
  contactInfo?: string;
  specs?: Record<string, string>;
  privacy?: 'public' | 'private';
  phone?: string;
  condition?: string; // 'new' | 'used' | 'damaged'
  subCategory?: string; // 'drones', 'parts', etc.

  /**
   * English translation, written by the news agent. Read it through
   * `localizePost` — `title`/`content` above are always the original.
   */
  en?: PostTranslation;
}


// =====================
// 4. ანგარი (Hangar / Builds)
// =====================
export interface DroneBuild {
  id: string;
  userId: string;
  name: string;
  frame: string;
  motors: string;
  fc_esc: string;
  vtx: string;
  camera: string;
  image?: string;
  status: 'flying' | 'broken' | 'wip';
  createdAt?: TimestampLike;
  likes?: number;
}

// =====================
// 5. ვლოგები და ჩატი (Vlogs & Chat)
// =====================
export interface VlogLink {
  platform: 'youtube' | 'instagram' | 'tiktok' | 'other';
  url: string;
  label?: string;
}

export interface VlogEntry {
  id: string;
  title: string;
  description?: string;
  thumbnail: string;
  coverImage?: string;
  /** Legacy/in-memory field. `videoUrl` is what `addVlog` actually persists. */
  url: string;
  videoUrl?: string;
  content?: string;
  author: string;
  authorName: string;
  authorId: string;
  authorAvatar: string;
  avatar?: string;
  views: number;
  likes: number;
  engagement?: number;
  isTrending?: boolean;
  createdAt: TimestampLike;
  timestamp?: string; 
  duration?: string;
  links?: VlogLink[];
  comments?: Comment[];
}

// ✅ გაერთიანებული და გასწორებული VlogChatMessage
export interface VlogChatMessage {
  id: string;
  vlogId?: string; // Optional because it might be a global chat message
  roomId?: string; // Optional for Meet rooms
  
  // Author Info
  authorId: string;
  authorName: string;
  avatar: string;
  authorReputation?: number;
  
  // Message Info
  text: string;
  translatedText?: string;
  timestamp: string;
  createdAt: TimestampLike;

  // Legacy/Duplicate fields handling (Optional)
  userId?: string;     // Use authorId instead where possible
  userName?: string;   // Use authorName instead where possible
  userAvatar?: string; // Use avatar instead where possible
}

export interface ChatMessage {
  id: string;
  roomId: string;
  authorId: string;
  authorName: string;
  avatar: string;
  text: string;
  timestamp: string;
  authorReputation?: number;
}

// =====================
// 6. სხვა ტიპები (Wiki, FAQ, Notifications)
// =====================
export interface WikiEntry {
  id: string;
  title: string;
  excerpt: string; 
  image?: string; 
  content: string;
  category: 'regulations' | 'guides' | 'technical';
  lastUpdated: string;
  author: string;
  comments?: Comment[]; 
}

export interface FAQEntry {
  id?: string; 
  question: string;
  answer: string;
  category?: string;
}

export interface UserQuestion {
  id: string;
  userId: string;
  userName: string;
  author?: string; 
  question: string;
  text?: string; 
  answer?: string; 
  status: 'pending' | 'answered';
  createdAt: TimestampLike;
  timestamp?: string; 
}

export interface Notification {
  id: string;
  recipientId: string; // ვის მისდის
  senderId: string;    // ვინ გააგზავნა
  senderName: string;
  senderAvatar?: string;
  type: 'like' | 'comment' | 'reply' | 'follow' | 'system' | 'mention' | 'vote';
  postId: string;
  postTitle: string;
  read: boolean;
  createdAt: TimestampLike;
  // userId და content ამოღებულია, რადგან ახალ სტრუქტურაში მათ postTitle და recipientId ანაცვლებს
}// ვინ გამოიწვია შეტყობინებ

export interface Preset {
  id: string;
  title: string;
  description: string;
  thumbnail: string;
  software: 'Lightroom' | 'Premiere' | 'Davinci' | 'LUTS' | 'Mobile';
  camera?: string; // მაგ: DJI Mini 3, GoPro
  price: 'free' | 'paid';
  priceAmount?: string; // მაგ: 15 GEL
  downloadUrl: string;
  authorId: string;
  authorName: string;
  createdAt: TimestampLike;
  command?: string; 
  tags?: string[];
}

export interface MeetRoomData {
  id: string;
  name: string;
  description: string;
  meetLink: string;
  coverImage: string;
  activeUsers: number;
  tags: string[];
  hostId?: string;
}

// =====================
// 9. STL კატალოგი (STL Catalog)
// =====================

/** A 3D-printable model published to the /stlFiles collection by an admin. */
export interface StlFile {
  id: string;
  title: string;
  type: string;
  frame: string;
  author: string;
  /** Preview image URL in Cloud Storage. */
  image: string;
  /** Direct download URL for the .stl binary in Cloud Storage. */
  downloadUrl: string;
  createdAt?: TimestampLike;
  /**
   * Legacy documents stored a pre-formatted date string instead of a
   * timestamp. Read-only: nothing writes this field any more.
   */
  date?: string;
  description?: string;
  material?: string;
  walls?: number | string;
  infill?: string;
  supports?: string;
  vtxMount?: string;
}

/** The admin-supplied half of an STL upload; the URLs are filled in server-side. */
export type StlFileDraft = Pick<StlFile, 'title' | 'type' | 'frame' | 'author'>;

/** The half of a DroneBuild a user fills in; ids and timestamps are assigned on write. */
export type DroneBuildDraft = Omit<DroneBuild, 'id' | 'userId' | 'createdAt'>;

// =====================
// 10. რუკის ლოკაციები (Map spots)
// =====================

/** LEARN Q&A (questions/{id}). Status "answered" and the counters are server-set. */
export interface Question {
  id: string;
  authorUid: string;
  title: string;
  body: string;
  lang: 'ka' | 'en';
  tags?: string[];
  discipline?: string;
  /** A build this question is about ("propwash on this build"). */
  buildId?: string;
  acceptedAnswerId?: string;
  status: 'open' | 'answered' | 'closed';
  answersCount?: number;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface Answer {
  id: string;
  authorUid: string;
  body: string;
  /** Weighted (trust level) sum of ±1 votes — server-owned. */
  voteScore?: number;
  voteCount?: number;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

/** LEARN: a CLI dump or VTX table the pilot brings back from a tool. Shown as text only. */
export interface BuildTune {
  kind: 'pid-cli' | 'vtx-table';
  firmwareVersion?: string;
  /** builds/{ownerUid}/{buildId}/tunes/<file> */
  storagePath: string;
  /** Milliseconds; set by the client when attached. */
  createdAt: number;
}

/** LEARN build (builds/{id}). `spec` is BuildSpec v1 (src/contracts/buildSpec.ts). */
export interface LearnBuild {
  id: string;
  ownerUid: string;
  title: string;
  description?: string;
  /** Language the owner wrote in; content is never machine-translated. */
  lang: 'ka' | 'en';
  discipline?: string;
  photos?: string[];
  spec?: import('./contracts/buildSpec').BuildSpecV1;
  parts?: import('./contracts/partsTaxonomy').Part[];
  tunes?: BuildTune[];
  visibility: 'public' | 'unlisted';
  status: 'draft' | 'published';
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

/**
 * A FLY spot (spots/{id}). Enums come from functions/config/reputation.json
 * `fly`; firestore.rules enforces them. `geohash` is written by onSpotWritten.
 */
export interface FlySpot {
  id: string;
  name: string;
  description?: string;
  /** Free-text extra warnings; structured ones are in `hazards`. */
  warnings?: string;
  lat: number;
  lng: number;
  geohash?: string;
  type: string;
  disciplines?: string[];
  hazards?: string[];
  permission: string;
  /** Can pilots currently get in. */
  access: 'open' | 'closed';
  visibility: 'public' | 'members';
  moderationStatus: 'pending' | 'approved' | 'rejected';
  photos?: string[];
  parking?: boolean;
  power?: boolean;
  authorId: string;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

/** What a pilot fills in; ownership, moderation status and timestamps are set by the service. */
export type FlySpotDraft = Pick<
  FlySpot,
  'name' | 'description' | 'warnings' | 'lat' | 'lng' | 'type' | 'disciplines' | 'hazards'
  | 'permission' | 'access' | 'visibility' | 'photos' | 'parking' | 'power'
>;

export interface SpotNote {
  id: string;
  authorId: string;
  text: string;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

// =====================
// 11. ამინდი (Flight weather)
// =====================

/**
 * Flight-relevant weather normalised from an Open-Meteo response.
 * The feed asks for Tbilisi. The map asks for a pin or the pilot's position.
 * Every field is already rounded for display.
 */
export interface FlightWeather {
  /** Celsius. */
  temp: number;
  /** km/h sustained. */
  wind: number;
  /** km/h gusting. */
  gusts: number;
  /** Degrees, meteorological convention (0 = from the north). */
  direction: number;
  /** Percent chance of precipitation. */
  rain: number;
  /** `HH:MM:SS` — today's sunset, or tomorrow's sunrise once the sun is down. */
  sunTime: string;
  isNight: boolean;
}
// =====================
// 12. ჯგუფური ფრენები (FLY — events)
// =====================
export type EventStatus = 'scheduled' | 'cancelled' | 'completed';
export type RsvpStatus = 'going' | 'waitlist' | 'cancelled';

export interface FlightEvent {
  id: string;
  hostUid: string;
  /** Up to fly.eventMaxCoHosts; they confirm attendance alongside the host. */
  coHostUids?: string[];
  title: string;
  description?: string;
  spotId: string;
  startsAt: TimestampLike;
  endsAt: TimestampLike;
  level: string;
  /** Absent = no limit. */
  capacity?: number;
  status: EventStatus;
  createdAt?: TimestampLike;
  /** Server-owned counters (rsvpToEvent / check-ins). */
  goingCount?: number;
  waitlistCount?: number;
  checkInCount?: number;
  /** Server-set once the completed flight counted toward the host's eventsHosted. */
  hostCounted?: boolean;
}

export interface EventRsvp {
  /** The pilot's uid (the document id). */
  uid: string;
  status: RsvpStatus;
  waitlistedAt?: TimestampLike;
  /** Server-only: set by the checkInToEvent / confirmAttendance callables. */
  checkedIn?: boolean;
  checkInMethod?: 'geo' | 'host';
  confirmedBy?: string;
}

// =====================
// 13. ვაჭრობა (TRADE — deals, reviews)
// =====================
export type DealStatus = 'requested' | 'accepted' | 'completed' | 'cancelled';

export interface Deal {
  /** `${listingId}_${buyerUid}` — one deal per buyer per listing. */
  id: string;
  listingId: string;
  buyerUid: string;
  sellerUid: string;
  participants: [string, string];
  status: DealStatus;
  confirmedBy: { buyer: boolean; seller: boolean };
  /** Server-only. */
  counted?: boolean;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface Review {
  dealId: string;
  authorUid: string;
  subjectUid: string;
  rating: number;
  body: string;
  createdAt?: TimestampLike;
}

/** users/{uid}/private/contact — never public. */
export interface PrivateContact {
  phone?: string;
  telegram?: string;
}

// ---------------------------------------------------------------------------
// TRADE: classifieds (listings/*, threads/*). Written only by Cloud Functions,
// except messages and a participant's own unread reset.
// ---------------------------------------------------------------------------
export type ListingStatus = 'draft' | 'pending-review' | 'active' | 'reserved' | 'sold' | 'expired' | 'removed';
export type ListingCondition = 'new' | 'like-new' | 'used' | 'for-parts';

export interface Listing {
  id: string;
  sellerUid: string;
  sellerName?: string;
  sellerAvatar?: string;
  sellerTrusted?: boolean;
  title: string;
  description: string;
  lang: 'ka' | 'en';
  category: string;
  brand: string;
  model: string;
  condition: ListingCondition;
  /** Whole GEL. */
  price: number;
  negotiable: boolean;
  region: string;
  photos: string[];
  buildId?: string;
  status: ListingStatus;
  removedReason?: 'seller' | 'moderator';
  /** Written by the server: the seller's acceptance of the policy version in force. */
  declaration?: { policyVersion: number; acceptedAt?: TimestampLike };
  /** Set by the server when the listing waits for (or got) a moderator decision. */
  moderation?: {
    reason: 'policy-keyword' | 'restricted-category' | 'reports';
    flags: Array<{ ruleId: string; kind: 'prohibited' | 'restricted'; keyword: string }>;
    previousStatus?: ListingStatus;
    reportCount?: number;
    createdAt?: TimestampLike;
    decision?: { action: 'approve' | 'remove'; by: string; at?: TimestampLike };
  };
  /** Restricted policy rules that apply to this listing (their buyer notice is shown). */
  restrictedRuleIds?: string[];
  expiresAt?: TimestampLike;
  publishedAt?: TimestampLike;
  bumpedAt?: TimestampLike;
  sortAt?: TimestampLike;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type ListingFields = Pick<Listing,
  'title' | 'description' | 'lang' | 'category' | 'brand' | 'model' | 'condition' | 'price' | 'negotiable' | 'region'
> & { buildId?: string | null };

export interface TradeThread {
  /** `${listingId}_${buyerUid}` */
  id: string;
  listingId: string;
  listingTitle: string;
  buyerUid: string;
  sellerUid: string;
  participants: [string, string];
  unread: Record<string, number>;
  lastMessageAt?: TimestampLike;
  lastMessagePreview?: string;
  lastSenderUid?: string;
}

export interface TradeMessage {
  id: string;
  senderUid: string;
  body: string;
  createdAt?: TimestampLike;
}
