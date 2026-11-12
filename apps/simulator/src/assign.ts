import type { SimDevice, SimRoute } from './vehicle.js';

export interface Assignment {
  device: SimDevice;
  route: SimRoute;
  direction: 0 | 1;
  /** 0–1: where along the line the vehicle starts */
  fraction: number;
}

/**
 * Puts every device on a route of the matching mode and spreads vehicles on the same route
 * evenly across both directions, like a real timetable would.
 *
 * Mode comes from the fleet label prefix ("TRAM-…" → tram, anything else → bus) until vehicles
 * get their own type column.
 */
export function assignVehicles(devices: SimDevice[], routes: SimRoute[]): Assignment[] {
  const byMode = {
    tram: routes.filter((r) => r.type === 'tram'),
    bus: routes.filter((r) => r.type === 'bus'),
  };
  const counters = { tram: 0, bus: 0 };

  const placed: Array<{ device: SimDevice; route: SimRoute }> = [];
  for (const device of devices) {
    const wanted = /^tram/i.test(device.label) ? 'tram' : 'bus';
    // Fall back to the other mode if the feed has no route of this kind
    const mode = byMode[wanted].length > 0 ? wanted : wanted === 'tram' ? 'bus' : 'tram';
    const pool = byMode[mode];
    if (pool.length === 0) continue;
    placed.push({ device, route: pool[counters[mode]++ % pool.length] });
  }

  const perRoute = new Map<string, number>();
  const totals = new Map<string, number>();
  for (const { route } of placed) totals.set(route.id, (totals.get(route.id) ?? 0) + 1);

  return placed.map(({ device, route }) => {
    const index = perRoute.get(route.id) ?? 0;
    perRoute.set(route.id, index + 1);
    const total = totals.get(route.id)!;
    // Spread over one full round trip: positions 0..1 outbound, then 0..1 inbound
    const roundTrip = (index / total) * 2;
    return {
      device,
      route,
      direction: roundTrip < 1 ? 0 : 1,
      fraction: roundTrip % 1,
    };
  });
}
