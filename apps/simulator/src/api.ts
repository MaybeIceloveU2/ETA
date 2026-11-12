import type { SimDevice, SimRoute, Telemetry } from './vehicle.js';

interface RouteSummary {
  id: string;
  shortName: string;
  type: 'bus' | 'tram';
}

interface RouteDetail extends RouteSummary {
  geometry: { type: 'LineString'; coordinates: Array<[number, number]> } | null;
  stops: Record<'0' | '1', Array<{ lat: number; lon: number }>>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Thin HTTP client for the endpoints the simulator needs. */
export class TransitApi {
  constructor(
    private readonly baseUrl: string,
    private readonly deviceKey: string,
  ) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(new URL(path, this.baseUrl), {
      ...init,
      headers: {
        'content-type': 'application/json',
        'x-device-key': this.deviceKey,
        ...init.headers,
      },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new ApiError(
        response.status,
        `${init.method ?? 'GET'} ${path} → ${response.status} ${text}`,
      );
    }
    return (await response.json()) as T;
  }

  /** Polls /health until the API answers, so the simulator can start before the API in Docker. */
  async waitUntilReady(timeoutMs = 60_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        await this.request('/health');
        return;
      } catch (error) {
        if (Date.now() > deadline) throw error;
        await new Promise((r) => setTimeout(r, 1_000));
      }
    }
  }

  devices(): Promise<SimDevice[]> {
    return this.request('/api/telemetry/devices');
  }

  /** Routes with geometry and stops, converted to what the simulator needs. */
  async routes(): Promise<Array<SimRoute & { shortName: string }>> {
    const summaries = await this.request<RouteSummary[]>('/api/routes');
    const details = await Promise.all(
      summaries.map((r) => this.request<RouteDetail>(`/api/routes/${encodeURIComponent(r.id)}`)),
    );
    return details
      .filter((r) => r.geometry && r.geometry.coordinates.length >= 2 && r.stops['0'].length >= 2)
      .map((r) => ({
        id: r.id,
        shortName: r.shortName,
        type: r.type,
        coordinates: r.geometry!.coordinates,
        stops: r.stops,
      }));
  }

  send(reading: Telemetry): Promise<{ accepted: boolean; live: boolean }> {
    return this.request('/api/telemetry', { method: 'POST', body: JSON.stringify(reading) });
  }
}
