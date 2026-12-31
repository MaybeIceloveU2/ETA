import { useEffect, useState } from 'react';
import { readPref, writePref } from './prefs';
import type { Theme } from './theme';

export type WeatherEffect = 'snow' | 'fog' | 'none';

export interface WeatherLook {
  theme: Theme;
  effect: WeatherEffect;
  /** In words, e.g. "Snow" or "Clear, night". */
  label: string;
}

export interface WeatherState {
  status: 'off' | 'loading' | 'ready' | 'error';
  look?: WeatherLook;
  /** false: location was refused or unavailable, so this is Potsdam's weather. */
  nearYou: boolean;
}

const POTSDAM = { lat: 52.4, lon: 13.06 };
const REFRESH_MS = 15 * 60_000; // Open-Meteo updates "current" every 15 min
const CACHE_KEY = 'weather-last';

/** WMO weather codes, as Open-Meteo returns them. */
function describe(code: number): string {
  if (code <= 1) return 'Clear';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Cloudy';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'Rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'Snow';
  if (code >= 95) return 'Thunderstorm';
  return 'Unknown weather';
}

/** Day is light, night is dark; snow falls on snow, fog drifts on fog and overcast skies. */
export function weatherLook(code: number, isDay: boolean): WeatherLook {
  const text = describe(code);
  const effect: WeatherEffect =
    text === 'Snow' ? 'snow' : text === 'Fog' || text === 'Cloudy' ? 'fog' : 'none';
  return { theme: isDay ? 'light' : 'dark', effect, label: isDay ? text : `${text}, night` };
}

function readCachedLook(): WeatherLook | undefined {
  try {
    const look = JSON.parse(readPref(CACHE_KEY) ?? 'null') as WeatherLook | null;
    return look && (look.theme === 'light' || look.theme === 'dark') ? look : undefined;
  } catch {
    return undefined;
  }
}

function currentPosition(): Promise<{ lat: number; lon: number; nearYou: boolean }> {
  return new Promise((resolve) => {
    const potsdam = () => resolve({ ...POTSDAM, nearYou: false });
    if (!('geolocation' in navigator)) return potsdam();
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, nearYou: true }),
      potsdam,
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: REFRESH_MS * 2 },
    );
  });
}

async function fetchLook(lat: number, lon: number): Promise<WeatherLook> {
  // ~1 km is enough for weather, so the exact position never leaves the device
  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=weather_code,is_day`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Weather service answered ${response.status}`);
  const body = (await response.json()) as {
    current?: { weather_code?: unknown; is_day?: unknown };
  };
  const code = body.current?.weather_code;
  const isDay = body.current?.is_day;
  if (typeof code !== 'number' || (isDay !== 0 && isDay !== 1)) {
    throw new Error('Unexpected weather response');
  }
  return weatherLook(code, isDay === 1);
}

/** Weather where the device is (or in Potsdam), only while `enabled`; refreshed every 15 min. */
export function useWeather(enabled: boolean): WeatherState {
  const [state, setState] = useState<WeatherState>({ status: 'off', nearYou: false });

  useEffect(() => {
    if (!enabled) {
      setState({ status: 'off', nearYou: false });
      return;
    }
    // Start from the last known look, so the theme does not flip (and rebuild the map) on load
    setState({ status: 'loading', look: readCachedLook(), nearYou: false });
    let cancelled = false;
    const load = async () => {
      try {
        const { lat, lon, nearYou } = await currentPosition();
        const look = await fetchLook(lat, lon);
        if (cancelled) return;
        writePref(CACHE_KEY, JSON.stringify(look));
        setState({ status: 'ready', look, nearYou });
      } catch {
        if (!cancelled) setState((s) => ({ ...s, status: 'error' }));
      }
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled]);

  return state;
}
