/**
 * Keep only the photo URLs that are safe to put in `href` / `src`: absolute
 * https addresses. Spot and build photos are user-written strings, and a
 * `javascript:` URL in an `<a href>` runs in our origin when clicked (React 18
 * only warns). firestore.rules refuses such values on write; this also covers
 * documents written before that rule existed.
 */
export const safePhotoUrls = (urls: readonly unknown[] | null | undefined): string[] =>
  (urls ?? []).filter((url): url is string => {
    if (typeof url !== 'string') return false;
    try {
      return new URL(url).protocol === 'https:';
    } catch {
      return false;
    }
  });
