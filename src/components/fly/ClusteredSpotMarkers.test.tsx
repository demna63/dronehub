// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { FlySpot } from '../../types';

const clusterer = vi.hoisted(() => ({ addMarkers: vi.fn(), clearMarkers: vi.fn(), setMap: vi.fn() }));
const refCalls = vi.hoisted(() => ({ attach: 0, detach: 0 }));

vi.mock('@googlemaps/markerclusterer', () => ({
  MarkerClusterer: vi.fn(function MarkerClusterer() { return clusterer; }),
}));
vi.mock('@vis.gl/react-google-maps', async () => {
  const ReactMod = await import('react');
  const AdvancedMarker = ReactMod.forwardRef<object, { children?: React.ReactNode; title?: string }>(({ children }, ref) => {
    // Behaves like the real component: hands the marker element to the ref.
    const marker = ReactMod.useMemo(() => ({ map: null }), []);
    ReactMod.useImperativeHandle(ref, () => marker, [marker]);
    return ReactMod.createElement('div', null, children);
  });
  return { AdvancedMarker, useMap: () => ({}) };
});

import ClusteredSpotMarkers from './ClusteredSpotMarkers';

const spot = (id: string): FlySpot => ({
  id, name: id, lat: 41.7, lng: 44.8, type: 'field', permission: 'public', access: 'open',
  visibility: 'public', moderationStatus: 'approved', authorId: 'a',
});

afterEach(() => { cleanup(); vi.clearAllMocks(); refCalls.attach = 0; refCalls.detach = 0; });

describe('ClusteredSpotMarkers', () => {
  it('renders and re-renders without an update loop (React #185)', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const spots = [spot('a'), spot('b'), spot('c')];
    const { rerender } = render(<ClusteredSpotMarkers spots={spots} selectedId={null} onSelect={() => {}} />);
    act(() => { rerender(<ClusteredSpotMarkers spots={spots} selectedId="b" onSelect={() => {}} />); });
    act(() => { rerender(<ClusteredSpotMarkers spots={spots} selectedId={null} onSelect={() => {}} />); });
    expect(errors).not.toHaveBeenCalled();
    // The selected pin is kept out of the clusterer.
    const lastAdd = clusterer.addMarkers.mock.calls.at(-1)?.[0] as unknown[];
    expect(lastAdd).toHaveLength(3);
    errors.mockRestore();
  });
});
