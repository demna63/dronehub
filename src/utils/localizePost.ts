import type { Post, PostTranslation } from '../types';
import type { Language } from './translations';

/** A usable translation: both strings present and non-blank. */
const isTranslation = (value: unknown): value is PostTranslation => {
  if (typeof value !== 'object' || value === null) return false;
  const { title, content } = value as Record<string, unknown>;
  return typeof title === 'string' && typeof content === 'string' && (title.trim() !== '' || content.trim() !== '');
};

/**
 * `post` with its title and body in `lang`, for display only.
 *
 * English comes from `post.en` (written by the news agent); Georgian, and any
 * post without a usable translation, is returned as stored. `post.en` arrives
 * straight from a Firestore document, so it is shape-checked rather than
 * trusted: a half-written translation falls back to the original instead of
 * rendering a blank card.
 *
 * Never pass the result to an edit or write path — that would save the
 * translation over the author's original text.
 */
export const localizePost = (post: Post, lang: Language): Post =>
  lang === 'en' && isTranslation(post.en)
    ? { ...post, title: post.en.title, content: post.en.content }
    : post;
