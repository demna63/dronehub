import { describe, expect, it } from 'vitest';
import type { Post } from '../types';
import { localizePost } from './localizePost';

const post = { id: 'p1', title: 'სათაური', content: 'ტექსტი' } as Post;
const translated = { ...post, en: { title: 'Title', content: 'Body', summary: 'S' } } as Post;

describe('localizePost', () => {
  it('uses the English translation in English', () => {
    const shown = localizePost(translated, 'en');
    expect(shown.title).toBe('Title');
    expect(shown.content).toBe('Body');
    expect(shown.id).toBe('p1');
  });

  it('returns the original object in Georgian', () => {
    expect(localizePost(translated, 'ka')).toBe(translated);
  });

  it('falls back to the original without a usable translation', () => {
    expect(localizePost(post, 'en')).toBe(post);
    const broken = { ...post, en: { title: 'Only title' } } as unknown as Post;
    expect(localizePost(broken, 'en')).toBe(broken);
    const blank = { ...post, en: { title: ' ', content: '' } } as Post;
    expect(localizePost(blank, 'en')).toBe(blank);
  });

  it('does not mutate the stored post', () => {
    localizePost(translated, 'en');
    expect(translated.title).toBe('სათაური');
  });
});
