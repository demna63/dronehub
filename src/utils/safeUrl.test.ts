import { describe, expect, it } from 'vitest';
import { safePhotoUrls } from './safeUrl';

describe('safePhotoUrls', () => {
  it('keeps https URLs in order', () => {
    expect(safePhotoUrls(['https://a/1.jpg', 'https://b/2.jpg'])).toEqual(['https://a/1.jpg', 'https://b/2.jpg']);
  });

  it.each([
    'javascript:alert(1)',
    ' JavaScript:alert(1)',
    'data:text/html,<script>1</script>',
    'http://a/1.jpg',
    'not a url',
    '',
  ])('drops %j', (url) => {
    expect(safePhotoUrls([url])).toEqual([]);
  });

  it('drops non-strings and tolerates a missing list', () => {
    expect(safePhotoUrls([42, null, 'https://a/1.jpg'])).toEqual(['https://a/1.jpg']);
    expect(safePhotoUrls(undefined)).toEqual([]);
  });
});
