/// <reference types="google.maps" />
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AdvancedMarker, useMap } from '@vis.gl/react-google-maps';
import { MarkerClusterer, type Renderer } from '@googlemaps/markerclusterer';
import { spotTypeOf } from '../../constants/spots';
import type { FlySpot } from '../../types';

const ACCENT = '#2dd4bf';

/** A cluster bubble in the site's accent, sized by count. */
const renderer: Renderer = {
  render: ({ count, position }) => {
    const size = count < 10 ? 32 : count < 50 ? 38 : 44;
    const el = document.createElement('div');
    el.style.cssText = `width:${size}px;height:${size}px;border-radius:9999px;display:flex;align-items:center;justify-content:center;`
      + `background:${ACCENT};color:#020617;font:800 13px/1 system-ui,sans-serif;border:3px solid #020617;box-shadow:0 0 0 2px ${ACCENT}55`;
    el.textContent = String(count);
    return new google.maps.marker.AdvancedMarkerElement({ position, content: el, zIndex: 1000 + count });
  },
};

const SpotPin: React.FC<{ type: string; selected: boolean; closed: boolean }> = ({ type, selected, closed }) => (
  <span
    className={`block rounded-full border-bg ${selected ? 'h-[22px] w-[22px] border-[3px]' : 'h-4 w-4 border-2'} ${closed ? 'opacity-50' : ''}`}
    style={{ backgroundColor: selected ? ACCENT : (spotTypeOf(type)?.color ?? ACCENT), boxShadow: selected ? `0 0 0 2px ${ACCENT}` : undefined }}
  />
);

interface Props {
  spots: readonly FlySpot[];
  selectedId: string | null;
  onSelect: (spot: FlySpot) => void;
}

/**
 * Spot markers grouped by @googlemaps/markerclusterer — the official plugin for
 * the same Maps JS API the map already loads, not a second map library.
 * The selected pin stays out of the clusterer so it is always visible.
 */
const ClusteredSpotMarkers: React.FC<Props> = ({ spots, selectedId, onSelect }) => {
  const map = useMap();
  const [markers, setMarkers] = useState<Record<string, google.maps.marker.AdvancedMarkerElement>>({});
  const clusterer = useMemo(() => (map ? new MarkerClusterer({ map, renderer }) : null), [map]);

  useEffect(() => () => { clusterer?.clearMarkers(); clusterer?.setMap(null); }, [clusterer]);

  useEffect(() => {
    if (!clusterer) return;
    clusterer.clearMarkers();
    clusterer.addMarkers(Object.entries(markers).filter(([id]) => id !== selectedId).map(([, m]) => m));
    // clearMarkers() detached every marker; the selected one stays on the map by itself.
    const selected = selectedId ? markers[selectedId] : undefined;
    if (selected && map) selected.map = map;
  }, [clusterer, markers, selectedId, map]);

  const setMarkerRef = useCallback((marker: google.maps.marker.AdvancedMarkerElement | null, id: string) => {
    setMarkers((prev) => {
      if ((marker && prev[id] === marker) || (!marker && !prev[id])) return prev;
      if (marker) return { ...prev, [id]: marker };
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  return (
    <>
      {spots.map((spot) => (
        <SpotMarker key={spot.id} spot={spot} selected={spot.id === selectedId} onSelect={onSelect} setMarkerRef={setMarkerRef} />
      ))}
    </>
  );
};

interface SpotMarkerProps {
  spot: FlySpot;
  selected: boolean;
  onSelect: (spot: FlySpot) => void;
  setMarkerRef: (marker: google.maps.marker.AdvancedMarkerElement | null, id: string) => void;
}

/**
 * One marker with a STABLE ref callback. An inline `ref={(m) => …}` is a new
 * function every render, so React detaches (null) and re-attaches it each time;
 * both calls change the marker map, which re-renders, which detaches again —
 * an infinite update loop (React error #185).
 */
const SpotMarker: React.FC<SpotMarkerProps> = ({ spot, selected, onSelect, setMarkerRef }) => {
  const ref = useCallback(
    (marker: google.maps.marker.AdvancedMarkerElement | null) => setMarkerRef(marker, spot.id),
    [setMarkerRef, spot.id],
  );
  return (
    <AdvancedMarker
      ref={ref}
      position={{ lat: spot.lat, lng: spot.lng }}
      title={spot.name}
      zIndex={selected ? 10 : 1}
      onClick={() => onSelect(spot)}
    >
      <SpotPin type={spot.type} selected={selected} closed={spot.access === 'closed'} />
    </AdvancedMarker>
  );
};

export default ClusteredSpotMarkers;
