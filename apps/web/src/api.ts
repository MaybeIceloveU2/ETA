import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import type { FeedbackPayload } from './lib/feedback';
import type { ArrivalsResponse, CrowdingHistory, LiveVehicle, Route, Stop } from './types';

/** Empty in dev (Vite proxies to the API); set VITE_API_URL when the API is on another origin. */
const API_URL = import.meta.env.VITE_API_URL ?? '';

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, { signal });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return (await response.json()) as T;
}

export type SendResult = { ok: true } | { ok: false; status: number; body: unknown };

/** POST /api/feedback. Throws only when the server cannot be reached. */
export async function postFeedback(payload: FeedbackPayload): Promise<SendResult> {
  const response = await fetch(`${API_URL}/api/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (response.ok) return { ok: true };
  return { ok: false, status: response.status, body: await response.json().catch(() => null) };
}

export interface Network {
  routes: Route[];
  stops: Stop[];
}

export type Loadable<T> =
  { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

/** Routes and stops change rarely: fetch once on load. */
export function useNetwork(): Loadable<Network> {
  const [state, setState] = useState<Loadable<Network>>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    Promise.all([getJson<Route[]>('/api/routes'), getJson<Stop[]>('/api/stops')])
      .then(
        ([routes, stops]) => !cancelled && setState({ status: 'ready', data: { routes, stops } }),
      )
      .catch((error: Error) => !cancelled && setState({ status: 'error', message: error.message }));
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

export type Connection = 'connecting' | 'live' | 'offline';

export interface LiveState {
  connection: Connection;
  vehicles: Map<string, LiveVehicle>;
  /** When the last update of any vehicle arrived (ISO) */
  lastUpdateAt: string | null;
}

/**
 * Live vehicle positions over Socket.IO. The server sends a snapshot on connect, then one event
 * per vehicle update; Socket.IO reconnects by itself and the next snapshot repairs any gap.
 */
export function useLiveVehicles(): LiveState {
  const [state, setState] = useState<LiveState>({
    connection: 'connecting',
    vehicles: new Map(),
    lastUpdateAt: null,
  });

  useEffect(() => {
    const socket = io(`${API_URL}/live`, { transports: ['websocket', 'polling'] });

    socket.on('connect', () => setState((s) => ({ ...s, connection: 'live' })));
    socket.on('disconnect', () => setState((s) => ({ ...s, connection: 'offline' })));
    socket.on('connect_error', () => setState((s) => ({ ...s, connection: 'offline' })));

    socket.on('vehicles:snapshot', (list: LiveVehicle[]) =>
      setState((s) => ({
        ...s,
        vehicles: new Map(list.map((v) => [v.vehicleId, v])),
        lastUpdateAt: list.length ? new Date().toISOString() : s.lastUpdateAt,
      })),
    );
    socket.on('vehicle:update', (vehicle: LiveVehicle) =>
      setState((s) => {
        const vehicles = new Map(s.vehicles);
        vehicles.set(vehicle.vehicleId, vehicle);
        return { ...s, vehicles, lastUpdateAt: new Date().toISOString() };
      }),
    );

    return () => {
      socket.disconnect();
    };
  }, []);

  return state;
}

export interface ArrivalsState {
  status: 'loading' | 'ready' | 'error';
  /** Last good answer; kept on error so the list does not vanish */
  data: ArrivalsResponse | null;
  /** Date.now() when `data` arrived. Countdowns start here, so a wrong phone clock cannot shift them. */
  receivedAt: number;
}

const LOADING: ArrivalsState = { status: 'loading', data: null, receivedAt: 0 };

/** Next vehicles at a stop, refreshed every 10 s. The old request is cancelled when the stop changes. */
export function useArrivals(stopId: string | null, refreshMs = 10_000): ArrivalsState {
  const [state, setState] = useState<ArrivalsState & { stopId: string | null }>({
    ...LOADING,
    stopId: null,
  });

  useEffect(() => {
    if (!stopId) return;
    let controller: AbortController | undefined;
    const load = () => {
      controller?.abort();
      controller = new AbortController();
      getJson<ArrivalsResponse>(
        `/api/stops/${encodeURIComponent(stopId)}/arrivals`,
        controller.signal,
      )
        .then((data) => setState({ status: 'ready', data, receivedAt: Date.now(), stopId }))
        .catch((error: Error) => {
          if (error.name === 'AbortError') return;
          setState((s) =>
            s.stopId === stopId
              ? { ...s, status: 'error' }
              : { ...LOADING, status: 'error', stopId },
          );
        });
    };
    load();
    const id = setInterval(load, refreshMs);
    return () => {
      clearInterval(id);
      controller?.abort();
    };
  }, [stopId, refreshMs]);

  // Until the new stop answers, never show the previous stop's arrivals
  return state.stopId === stopId ? state : LOADING;
}

/** Re-renders every `ms` so relative times ("12 s ago") stay current. */
export type HistoryState =
  { status: 'loading' } | { status: 'ready'; data: CrowdingHistory } | { status: 'error' };

/** Usual crowding per hour for a line; loaded once per line + direction (it changes slowly). */
export function useCrowdingHistory(routeId: string | null, direction: 0 | 1 | null): HistoryState {
  const key = routeId ? `${routeId}:${direction ?? ''}` : null;
  const [result, setResult] = useState<{ key: string; state: HistoryState } | null>(null);

  useEffect(() => {
    if (!key || !routeId) return;
    const controller = new AbortController();
    const query = direction === null ? '' : `?direction=${direction}`;
    getJson<CrowdingHistory>(
      `/api/routes/${encodeURIComponent(routeId)}/crowding${query}`,
      controller.signal,
    )
      .then((data) => setResult({ key, state: { status: 'ready', data } }))
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key, state: { status: 'error' } });
      });
    return () => controller.abort();
  }, [key, routeId, direction]);

  return result?.key === key ? result.state : { status: 'loading' };
}

export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
