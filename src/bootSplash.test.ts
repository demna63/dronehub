// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOT_SPLASH_ID, hideBootSplash } from './bootSplash';

const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');

describe('boot splash', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('sits outside #root, so prerender and postMeta never overwrite it', () => {
    const splashAt = html.indexOf(`id="${BOOT_SPLASH_ID}"`);
    const rootAt = html.indexOf('<div id="root"></div>');
    expect(splashAt).toBeGreaterThan(-1);
    expect(rootAt).toBeGreaterThan(splashAt);
  });

  it('uncovers the page by CSS alone when JS is late or off', () => {
    expect(html).toMatch(/animation: dhg-splash-out [^;]*10s forwards/);
    expect(html).toMatch(/<noscript><style>#dhg-splash \{ display: none; \}<\/style><\/noscript>/);
  });

  it('is removed after the first painted frame', () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<div id="${BOOT_SPLASH_ID}"></div><div id="root"></div>`;
    hideBootSplash();
    expect(document.getElementById(BOOT_SPLASH_ID)).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(document.getElementById(BOOT_SPLASH_ID)).toBeNull();
  });

  it('does nothing when there is no splash', () => {
    document.body.innerHTML = '<div id="root"></div>';
    expect(() => hideBootSplash()).not.toThrow();
  });
});
