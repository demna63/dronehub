// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

/**
 * The feed's Tbilisi reading is shared per page load (module state) and kept in
 * localStorage for ten minutes across loads. Each test imports a fresh module so
 * the per-load promise does not leak between them.
 */
const forecast = {
  current: {
    temperature_2m: -3.4,
    wind_speed_10m: 3.2,
    wind_gusts_10m: 6,
    wind_direction_10m: 90,
    precipitation_probability: 0,
  },
  daily: {
    sunrise: ['2026-12-26T08:21', '2026-12-27T08:21'],
    sunset: ['2099-12-26T17:42', '2099-12-27T17:43'],
  },
};

const okResponse = () => ({ ok: true, status: 200, json: async () => forecast }) as unknown as Response;

const freshHook = async () => (await import('./useFlightWeather')).useFlightWeather;

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useFlightWeather cache', () => {
  it('fetches once, then serves the next page load from the cache', async () => {
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal('fetch', fetchMock);

    const first = renderHook(await freshHook());
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    expect(first.result.current.weather?.temp).toBe(-3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    first.unmount();

    // A new page load: module state is gone, the stored reading is not.
    vi.resetModules();
    const second = renderHook(await freshHook());
    await waitFor(() => expect(second.result.current.loading).toBe(false));
    expect(second.result.current.weather?.temp).toBe(-3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refetches once the stored reading is older than ten minutes', async () => {
    window.localStorage.setItem('dhg:weather:tbilisi', JSON.stringify({
      at: Date.now() - 11 * 60 * 1000,
      weather: { temp: 30, wind: 0, gusts: 0, direction: 0, rain: 0, sunTime: '17:42', isNight: false },
    }));
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(await freshHook());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.weather?.temp).toBe(-3);
  });

  it('stores nothing after a failed request and reports the reading as unknown', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429 }) as Response));

    const { result } = renderHook(await freshHook());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.weather).toBeNull();
    expect(result.current.verdict).toBe('UNKNOWN');
    expect(window.localStorage.getItem('dhg:weather:tbilisi')).toBeNull();
  });

  it('ignores a corrupt entry instead of failing', async () => {
    window.localStorage.setItem('dhg:weather:tbilisi', '{not json');
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(await freshHook());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.weather?.temp).toBe(-3);
  });
});
