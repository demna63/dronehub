import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/firebase', () => ({ db: {} }));

import { effectiveSort, listingErrorKey } from './listingsService';
import { threadErrorKey, messageFits } from './threadsService';

describe('listing query', () => {
  it('a price range forces a price sort (Firestore: the first orderBy must be the inequality field)', () => {
    expect(effectiveSort({ sort: 'newest' })).toBe('newest');
    expect(effectiveSort({ sort: 'newest', minPrice: 10 })).toBe('price-asc');
    expect(effectiveSort({ sort: 'price-desc', maxPrice: 10 })).toBe('price-desc');
  });
});

describe('server reasons → messages', () => {
  it('maps machine reasons and falls back to a generic key', () => {
    expect(listingErrorKey({ details: { reason: 'listing-limit' } })).toBe('listing_err_limit');
    expect(listingErrorKey({ details: { reason: 'marketplace-closed' } })).toBe('listing_err_closed');
    expect(listingErrorKey(new Error('???'))).toBe('listing_err_generic');
    expect(threadErrorKey({ details: { reason: 'thread-limit' } })).toBe('thread_err_limit');
  });

  it('a message must be 1–2000 characters after trimming', () => {
    expect(messageFits('   ')).toBe(false);
    expect(messageFits('hi')).toBe(true);
    expect(messageFits('x'.repeat(2001))).toBe(false);
  });
});
