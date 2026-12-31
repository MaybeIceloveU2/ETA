import type { ArrivalStatus, CrowdingLevel, HourCrowding, LiveVehicle, Route } from '../types';

/** Plain-language crowding, so the meaning never depends on colour alone (NFR3.2). */
export const CROWDING_TEXT: Record<CrowdingLevel, string> = {
  low: 'Plenty of seats',
  medium: 'Few seats left',
  high: 'Standing room only',
  unknown: 'No passenger data',
};

/** Number of filled people icons, like the occupancy indicator in German journey planners. */
export const CROWDING_ICONS: Record<CrowdingLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
  unknown: 0,
};

/** Where the vehicle is heading: outbound runs to the route's end point, inbound back to the start. */
export function destination(vehicle: LiveVehicle, route: Route | undefined): string {
  if (!route) return 'Not in service';
  const towards = vehicle.direction === 1 ? route.startPoint : route.endPoint;
  return towards ?? route.longName ?? route.shortName;
}

/** Seconds left, counted down locally from when the answer arrived. */
export function secondsLeft(etaSeconds: number, receivedAt: number, now: number): number {
  return Math.max(0, etaSeconds - (now - receivedAt) / 1000);
}

/** Departure-board wording: "At stop", "Leaving", "Now", "3 min"; "about" after a turnaround. */
export function arrivalText(status: ArrivalStatus, seconds: number): string {
  if (status === 'at_stop') return 'At stop';
  if (status === 'leaving') return 'Leaving';
  const minutes = Math.max(1, Math.round(seconds / 60));
  // A vehicle still to turn round at the terminus is never "Now": the layover makes it uncertain
  if (status === 'after_turnaround') return `about ${minutes} min`;
  return seconds < 45 ? 'Now' : `${minutes} min`;
}

/** A vehicle that has not reported for a while may have lost its signal. */
export const SIGNAL_LOST_AFTER_MS = 30_000;

export function isSignalLost(vehicle: LiveVehicle, now: number): boolean {
  return now - Date.parse(vehicle.recordedAt) > SIGNAL_LOST_AFTER_MS;
}

export function movement(vehicle: LiveVehicle, now: number): string {
  if (isSignalLost(vehicle, now)) return 'Signal lost';
  if (vehicle.speedKmh === null) return 'Moving';
  if (vehicle.speedKmh < 2) return 'At a stop';
  return `${Math.round(vehicle.speedKmh)} km/h`;
}

export function secondsAgo(iso: string | null, now: number): string {
  if (!iso) return 'waiting for data';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 2) return 'just now';
  if (s < 60) return `${s} s ago`;
  return `${Math.round(s / 60)} min ago`;
}

/** Text colour (dark or white) that stays readable on a route's badge colour. */
export function badgeTextColor(hex: string | null): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // pick whichever gives the higher WCAG contrast ratio
  return (luminance + 0.05) / 0.05 > 1.05 / (luminance + 0.05) ? '#14213d' : '#ffffff';
}

export const FALLBACK_ROUTE_COLOR = { bus: '#5b6b85', tram: '#b8122d' } as const;

export function routeColor(route: Pick<Route, 'color' | 'type'> | undefined): string {
  if (!route) return '#8a94a6';
  return route.color ?? FALLBACK_ROUTE_COLOR[route.type];
}

/** Hour of the day (0–23) in a time zone, e.g. the API's Europe/Berlin. */
export function localHour(now: number, timeZone: string): number {
  const hour = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(now);
  return Number(hour);
}

export const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** One sentence for the crowding history chart, so it never relies on the bars alone. */
export function crowdingSummary(hours: HourCrowding[], currentHour: number): string {
  const known = hours.filter((h) => h.occupancy !== null);
  if (known.length === 0) return 'No history yet. It builds up as vehicles report.';
  const busiest = known.reduce((a, b) => ((b.occupancy ?? 0) > (a.occupancy ?? 0) ? b : a));
  const now = hours[currentHour];
  const nowText =
    now && now.occupancy !== null
      ? `Usually ${CROWDING_TEXT[now.level].toLowerCase()} at this hour.`
      : 'No history for this hour yet.';
  return `${nowText} Busiest around ${hourLabel(busiest.hour)}.`;
}
