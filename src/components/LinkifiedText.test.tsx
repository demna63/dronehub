// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import LinkifiedText from './LinkifiedText';

describe('LinkifiedText', () => {
  it('renders the source URL as a link that opens in a new tab', () => {
    render(<p><LinkifiedText text={'წყარო: DroneDJ\nhttps://dronedj.com/a/'} /></p>);
    const link = screen.getByRole('link', { name: 'https://dronedj.com/a/' });
    expect(link.getAttribute('href')).toBe('https://dronedj.com/a/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow ugc');
  });

  it('never renders text as HTML', () => {
    const { container } = render(<p><LinkifiedText text={'<img src=x onerror=alert(1)>'} /></p>);
    expect(container.querySelector('img')).toBeNull();
  });
});
