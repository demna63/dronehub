import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { APIProvider, AdvancedMarker, Map, useMap, type MapCameraChangedEvent, type MapMouseEvent } from '@vis.gl/react-google-maps';
import { List, Navigation, Plus, X } from 'lucide-react';
import PageHeader from '../PageHeader';
import ClusteredSpotMarkers from './ClusteredSpotMarkers';
import SpotForm from './SpotForm';
import { useLanguage } from '../../contexts/useLanguage';
import { useToast } from '../../contexts/useToast';
import { REPUTATION } from '../../config/reputation';
import { SPOT_TYPES } from '../../constants/spots';
import { getSpot, getSpotsInViewport } from '../../services/spotsService';
import { listUpcomingEventSpotIds } from '../../services/eventsService';
import { DEFAULT_SPOT_FILTERS, filterSpots, isFiltering, type SpotFilters } from '../../utils/spotFilters';
import type { Viewport } from '../../utils/spotGeo';
import type { FlySpot, User } from '../../types';

const MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const MAPS_ID = (import.meta.env.VITE_GOOGLE_MAPS_ID as string | undefined) || 'DEMO_MAP_ID';
const TBILISI = { lat: 41.7151, lng: 44.8271 };
const VIEWPORT_DEBOUNCE_MS = 350;

const SELECT = 'h-9 rounded-[10px] border border-white/10 bg-bg px-2.5 text-xs font-bold text-ink focus:border-accent/50 focus:outline-none';
const ICON_BTN = 'flex h-10 w-10 items-center justify-center rounded-[10px] border border-white/[0.12] bg-surface text-ink hover:bg-white/5 disabled:opacity-60';
const PRIMARY = 'flex h-10 items-center justify-center gap-2 rounded-[10px] bg-accent-fill px-4 text-sm font-bold text-white hover:bg-accent-fill-hover disabled:opacity-60';

interface Camera { lat: number; lng: number; zoom: number; token: number }

const FlyTo: React.FC<{ camera: Camera | null }> = ({ camera }) => {
  const map = useMap();
  useEffect(() => {
    if (!map || !camera) return;
    map.panTo({ lat: camera.lat, lng: camera.lng });
    map.setZoom(camera.zoom);
  }, [map, camera]);
  return null;
};

interface SpotsMapPageProps {
  currentUser?: User | null;
  onLoginClick?: () => void;
}

/**
 * The FLY map: approved spots in the current viewport (geohash queries),
 * clustered, filtered by type / discipline / upcoming flight. Location is read
 * only when the pilot taps "my location" — no background tracking.
 */
const SpotsMapPage: React.FC<SpotsMapPageProps> = ({ currentUser = null, onLoginClick }) => {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const [spots, setSpots] = useState<FlySpot[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [filters, setFilters] = useState<SpotFilters>(DEFAULT_SPOT_FILTERS);
  const [upcoming, setUpcoming] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<FlySpot | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [draftPos, setDraftPos] = useState<{ lat: number; lng: number } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [camera, setCamera] = useState<Camera | null>(null);
  const [locating, setLocating] = useState(false);
  const viewport = useRef<Viewport | null>(null);
  const debounce = useRef<number | undefined>(undefined);
  const request = useRef(0);
  const signedIn = Boolean(currentUser);

  const load = useCallback(async (v: Viewport) => {
    const id = ++request.current;
    setLoading(true);
    try {
      const found = await getSpotsInViewport(v, signedIn);
      if (id !== request.current) return;
      setSpots(found);
      setFailed(false);
    } catch (error) {
      if (id !== request.current) return;
      console.error('Spots query failed:', error);
      setFailed(true);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [signedIn]);

  useEffect(() => () => window.clearTimeout(debounce.current), []);
  useEffect(() => { if (viewport.current) void load(viewport.current); }, [load]);

  useEffect(() => {
    let cancelled = false;
    listUpcomingEventSpotIds()
      .then((ids) => { if (!cancelled) setUpcoming(ids); })
      .catch((error) => console.error('Upcoming events query failed:', error));
    return () => { cancelled = true; };
  }, []);

  // A shared link (/map?spot=id) opens that spot.
  const linkedId = params.get('spot');
  useEffect(() => {
    if (!linkedId) return;
    let cancelled = false;
    void getSpot(linkedId).then((spot) => {
      if (cancelled || !spot) return;
      setSelected(spot);
      setCamera({ lat: spot.lat, lng: spot.lng, zoom: 15, token: Date.now() });
    });
    return () => { cancelled = true; };
  }, [linkedId]);

  const onBoundsChanged = (event: MapCameraChangedEvent) => {
    viewport.current = event.detail.bounds;
    window.clearTimeout(debounce.current);
    debounce.current = window.setTimeout(() => { if (viewport.current) void load(viewport.current); }, VIEWPORT_DEBOUNCE_MS);
  };

  const shown = useMemo(() => filterSpots(spots, filters, upcoming), [spots, filters, upcoming]);

  const select = (spot: FlySpot | null) => {
    setSelected(spot);
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (spot) next.set('spot', spot.id); else next.delete('spot');
      return next;
    }, { replace: true });
  };

  const locate = () => {
    if (!('geolocation' in navigator)) { showToast(t('spot_locate_unavailable'), 'error'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCamera({ ...here, zoom: 13, token: Date.now() });
        if (picking) setDraftPos(here);
      },
      () => { setLocating(false); showToast(t('spot_locate_failed'), 'error'); },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  const startAdd = () => {
    if (!currentUser) { showToast(t('spot_add_needs_auth'), 'error'); onLoginClick?.(); return; }
    if (currentUser.restricted) { showToast(t('fly_restricted'), 'error'); return; }
    select(null);
    setDraftPos(null);
    setPicking(true);
  };

  const cancelAdd = () => { setPicking(false); setDraftPos(null); };

  const onMapClick = (event: MapMouseEvent) => {
    if (!picking || !event.detail.latLng) return;
    setDraftPos(event.detail.latLng);
  };

  const onSaved = (spotId: string, status: FlySpot['moderationStatus']) => {
    setPicking(false);
    setDraftPos(null);
    if (status === 'approved' && viewport.current) void load(viewport.current);
    if (status === 'approved') setParams((prev) => { const n = new URLSearchParams(prev); n.set('spot', spotId); return n; }, { replace: true });
  };

  const setFilter = <K extends keyof SpotFilters>(key: K, value: SpotFilters[K]) => setFilters((f) => ({ ...f, [key]: value }));

  const filterBar = (
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor="spot-filter-type">{t('spot_field_type')}</label>
      <select id="spot-filter-type" className={SELECT} value={filters.type} onChange={(e) => setFilter('type', e.target.value)}>
        <option value="all">{t('spot_filter_all_types')}</option>
        {SPOT_TYPES.map((type) => <option key={type.id} value={type.id}>{t(type.labelKey)}</option>)}
      </select>
      <label className="sr-only" htmlFor="spot-filter-discipline">{t('spot_field_disciplines')}</label>
      <select id="spot-filter-discipline" className={SELECT} value={filters.discipline} onChange={(e) => setFilter('discipline', e.target.value)}>
        <option value="all">{t('spot_filter_all_disciplines')}</option>
        {REPUTATION.disciplines.map((id) => <option key={id} value={id}>{t(`discipline_${id}`)}</option>)}
      </select>
      <label className="flex h-9 items-center gap-2 rounded-[10px] border border-white/10 px-2.5 text-xs font-bold text-ink-2">
        <input type="checkbox" checked={filters.upcomingOnly} onChange={(e) => setFilter('upcomingOnly', e.target.checked)} />
        {t('spot_filter_upcoming')}
      </label>
      <label className="sr-only" htmlFor="spot-filter-query">{t('spot_search')}</label>
      <input id="spot-filter-query" type="search" className={`${SELECT} min-w-0 flex-1 font-normal`} placeholder={t('spot_search')}
        value={filters.query} onChange={(e) => setFilter('query', e.target.value)} />
    </div>
  );

  const emptyState = !loading && !failed && shown.length === 0 && !picking && (
    <div className="pointer-events-auto rounded-2xl border border-line bg-surface/95 px-4 py-3 text-center text-[13px] text-ink-2">
      <p className="font-bold text-ink">{t(isFiltering(filters) ? 'spot_empty_filtered' : 'spot_empty_viewport')}</p>
      {isFiltering(filters) ? (
        <button type="button" className="mt-1 font-bold text-accent hover:underline" onClick={() => setFilters(DEFAULT_SPOT_FILTERS)}>{t('spot_filter_reset')}</button>
      ) : (
        <button type="button" className="mt-1 font-bold text-accent hover:underline" onClick={startAdd}>{t('spot_add')}</button>
      )}
    </div>
  );

  return (
    <div className="relative -mx-4 -mb-4 -mt-6 flex h-[calc(100dvh-4rem)] flex-col overflow-hidden md:m-0 md:h-full md:rounded-2xl md:border md:border-line">
      <div className="z-[400] flex flex-col gap-2.5 border-b border-line bg-bg/95 px-4 py-3">
        <div className="flex items-end justify-between gap-2">
          <PageHeader title={t('spots_title')} subtitle={t('spots_subtitle')} size="panel" />
          <div className="flex shrink-0 gap-2">
            <button type="button" aria-label={t('spot_list_toggle', { count: shown.length })} aria-pressed={listOpen} onClick={() => setListOpen((o) => !o)} className={ICON_BTN}><List size={18} aria-hidden="true" /></button>
            <button type="button" aria-label={t('spot_locate')} onClick={locate} disabled={locating} className={ICON_BTN}><Navigation size={18} aria-hidden="true" /></button>
            <button type="button" onClick={startAdd} disabled={picking} className={PRIMARY}><Plus size={16} aria-hidden="true" /><span className="hidden sm:inline">{t('spot_add')}</span></button>
          </div>
        </div>
        {filterBar}
        {picking && (
          <div className="flex items-center gap-2 rounded-[10px] bg-warn px-3 py-2 text-[13px] font-bold text-[#451a03]">
            <span className="min-w-0 flex-1">{t(draftPos ? 'spot_pick_drag' : 'spot_pick_hint')}</span>
            {draftPos && <button type="button" onClick={() => setFormOpen(true)} className="rounded-md bg-black/10 px-2.5 py-1 hover:bg-black/20">{t('spot_pick_continue')}</button>}
            <button type="button" aria-label={t('action_cancel')} onClick={cancelAdd} className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-black/10"><X size={16} aria-hidden="true" /></button>
          </div>
        )}
      </div>

      <div className={`relative flex-1 bg-[#0b1324] ${picking ? 'cursor-crosshair' : ''}`}>
        {!MAPS_API_KEY ? (
          <div className="flex h-full items-center justify-center p-8 text-center text-sm text-ink-2">{t('map_not_configured')}</div>
        ) : (
          <APIProvider apiKey={MAPS_API_KEY}>
            <Map mapId={MAPS_ID} defaultCenter={TBILISI} defaultZoom={11} colorScheme="DARK" gestureHandling="greedy"
              disableDefaultUI zoomControl onClick={onMapClick} onBoundsChanged={onBoundsChanged} className="h-full w-full">
              <FlyTo camera={camera} />
              <ClusteredSpotMarkers spots={picking ? [] : shown} selectedId={selected?.id ?? null} onSelect={select} />
              {picking && draftPos && (
                <AdvancedMarker position={draftPos} draggable zIndex={20} title={t('spot_add_title')}
                  onDragEnd={(e) => { const p = e.latLng; if (p) setDraftPos({ lat: p.lat(), lng: p.lng() }); }}>
                  <span className="block h-[22px] w-[22px] rounded-full border-[3px] border-bg bg-accent shadow-[0_0_0_2px_#2dd4bf]" />
                </AdvancedMarker>
              )}
            </Map>
          </APIProvider>
        )}

        <div className="pointer-events-none absolute inset-x-0 top-3 z-[400] flex justify-center px-4">
          {failed && <p role="alert" className="pointer-events-auto rounded-xl bg-bad px-3 py-2 text-xs font-bold text-white">{t('spot_load_failed')}</p>}
          {emptyState}
        </div>

        {listOpen && (
          <section aria-label={t('spot_list_toggle', { count: shown.length })} className="absolute inset-y-0 left-0 z-[450] w-full max-w-xs overflow-y-auto border-r border-line bg-surface p-3">
            <p className="mb-2 text-xs font-bold text-ink-3">{t('spot_list_count', { count: shown.length })}</p>
            <ul className="space-y-1">
              {shown.map((spot) => (
                <li key={spot.id}>
                  <button type="button" onClick={() => { select(spot); setCamera({ lat: spot.lat, lng: spot.lng, zoom: 15, token: Date.now() }); setListOpen(false); }}
                    className="w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-white/5">
                    <span className="block font-bold text-ink">{spot.name}</span>
                    <span className="block text-xs text-ink-3">{t(`spot_type_${spot.type}`)}{upcoming.has(spot.id) ? ` · ${t('spot_has_upcoming')}` : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {selected && !picking && (
          <section aria-label={selected.name} className="absolute inset-x-0 bottom-0 z-[400] rounded-t-2xl border-t border-line bg-surface p-4 md:inset-x-auto md:bottom-5 md:right-5 md:w-[320px] md:rounded-2xl md:border">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-base font-extrabold text-ink">{selected.name}</h2>
                <p className="text-xs text-ink-3">
                  {t(`spot_type_${selected.type}`)}
                  {selected.access === 'closed' ? ` · ${t('spot_access_closed')}` : ''}
                  {upcoming.has(selected.id) ? ` · ${t('spot_has_upcoming')}` : ''}
                </p>
              </div>
              <button type="button" aria-label={t('action_close')} onClick={() => select(null)} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-3 hover:bg-white/5"><X size={16} aria-hidden="true" /></button>
            </div>
            <Link to={`/spots/${selected.id}`} className={`${PRIMARY} mt-3 w-full`}>{t('spot_open_page')}</Link>
          </section>
        )}
      </div>

      {currentUser && (
        <SpotForm isOpen={formOpen} onClose={() => setFormOpen(false)} currentUser={currentUser} position={draftPos} onSaved={onSaved} />
      )}
    </div>
  );
};

export default SpotsMapPage;
