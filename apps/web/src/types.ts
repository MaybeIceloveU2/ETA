// Mirrors the API's response shapes (apps/api/src/network, apps/api/src/telemetry).
// A shared types package can replace this copy once more apps need it.

export type CrowdingLevel = 'low' | 'medium' | 'high' | 'unknown';
export type RouteType = 'bus' | 'tram';

export interface Route {
  id: string;
  shortName: string;
  longName: string | null;
  type: RouteType;
  color: string | null;
  startPoint: string | null;
  endPoint: string | null;
  totalDistanceM: number | null;
  geometry: { type: 'LineString'; coordinates: Array<[number, number]> } | null;
}

export interface Stop {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

export interface LiveVehicle {
  vehicleId: string;
  label: string;
  capacity: number;
  lat: number;
  lon: number;
  speedKmh: number | null;
  heading: number | null;
  passengerCount: number | null;
  occupancy: number | null;
  crowding: CrowdingLevel;
  routeId: string | null;
  direction: 0 | 1 | null;
  recordedAt: string;
  receivedAt: string;
}

// apps/api/src/eta
export type ArrivalStatus = 'at_stop' | 'leaving' | 'approaching' | 'after_turnaround';

export interface Arrival {
  vehicleId: string;
  label: string;
  routeId: string;
  /** Direction when the vehicle serves this stop */
  direction: 0 | 1;
  destination: string;
  etaSeconds: number;
  status: ArrivalStatus;
  crowding: CrowdingLevel;
}

export interface ArrivalsResponse {
  stop: { id: string; name: string };
  generatedAt: string;
  arrivals: Arrival[];
}

/** GET /api/routes/:id/crowding: usual crowding per local hour, mirrors the API. */
export interface HourCrowding {
  hour: number;
  occupancy: number | null;
  level: CrowdingLevel;
  samples: number;
}

export interface CrowdingHistory {
  routeId: string;
  direction: 0 | 1 | null;
  days: number;
  timezone: string;
  minSamples: number;
  hours: HourCrowding[];
}
