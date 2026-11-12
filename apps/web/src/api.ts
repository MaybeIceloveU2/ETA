import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import type { LiveVehicle, Route, Stop } from './types';

/** Empty in dev (Vite proxies to the API); set VITE_API_URL when the API is on another origin. */
const API_URL = import.meta.env.VITE_API_URL ?? '';

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API_URL}${path}`);
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return (await response.json()) as T;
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

/** Re-renders every `ms` so relative times ("12 s ago") stay current. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
