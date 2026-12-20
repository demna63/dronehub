import { describe, expect, it } from 'vitest';
import { linkifySegments } from './linkify';

describe('linkifySegments', () => {
  it('keeps text without URLs as one segment', () => {
    expect(linkifySegments('უბრალო ტექსტი')).toEqual([{ kind: 'text', value: 'უბრალო ტექსტი' }]);
    expect(linkifySegments('')).toEqual([]);
  });

  it('turns the news agent source line into a link', () => {
    const text = 'წყარო: DroneDJ, 2026-12-18\nhttps://dronedj.com/2026/12/18/dji-avata-3/\n\n#FPV';
    expect(linkifySegments(text)).toEqual([
      { kind: 'text', value: 'წყარო: DroneDJ, 2026-12-18\n' },
      { kind: 'url', value: 'https://dronedj.com/2026/12/18/dji-avata-3/' },
      { kind: 'text', value: '\n\n#FPV' },
    ]);
  });

  it('drops sentence punctuation and unbalanced brackets after a URL', () => {
    expect(linkifySegments('ნახე https://example.com/a.')).toEqual([
      { kind: 'text', value: 'ნახე ' },
      { kind: 'url', value: 'https://example.com/a' },
      { kind: 'text', value: '.' },
    ]);
    expect(linkifySegments('(https://example.com/x)')[1]).toEqual({ kind: 'url', value: 'https://example.com/x' });
  });

  it('keeps balanced brackets and query strings', () => {
    expect(linkifySegments('https://en.wikipedia.org/wiki/FPV_(drone)')[0].value)
      .toBe('https://en.wikipedia.org/wiki/FPV_(drone)');
    expect(linkifySegments('https://youtube.com/watch?v=abc&t=10s')[0].value)
      .toBe('https://youtube.com/watch?v=abc&t=10s');
  });

  it('never links other schemes or hosts without a dot', () => {
    for (const t of ['javascript:alert(1)', 'data:text/html,x', 'http://localhost/a', 'ftp://x.com/a']) {
      expect(linkifySegments(t).every((s) => s.kind === 'text')).toBe(true);
    }
  });

  it('finds several URLs', () => {
    const urls = linkifySegments('a https://a.com b http://b.org/x c').filter((s) => s.kind === 'url');
    expect(urls.map((s) => s.value)).toEqual(['https://a.com', 'http://b.org/x']);
  });
});
