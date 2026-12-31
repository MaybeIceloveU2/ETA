/**
 * Crowding history (UC003): how full a line usually is at each hour of the day. Pure, so it is
 * unit-tested directly; the averaging itself happens in SQL (NetworkService.crowdingHistory).
 */
import { levelForRatio, type CrowdingLevel } from '../telemetry/telemetry.logic.js';

/** Hours of the day are counted in local time, so 08:00 means the morning rush all year. */
export const LOCAL_TIMEZONE = 'Europe/Berlin';

/** About 1.5 min of one vehicle reporting every 3 s. Fewer readings say little about an hour. */
export const MIN_SAMPLES_PER_HOUR = 30;

// a type, not an interface, so it also fits drizzle's execute<Record<string, unknown>>
export type HourRow = {
  hour: number;
  /** Mean of passengerCount / capacity over the readings in this hour. */
  occupancy: number;
  samples: number;
};

export interface HourCrowding {
  hour: number;
  /** null when there are fewer than the minimum readings for this hour. */
  occupancy: number | null;
  level: CrowdingLevel;
  samples: number;
}

/** Always 24 entries, hour 0 to 23, so a chart can draw every hour. */
export function hourlyCrowding(rows: HourRow[], minSamples = MIN_SAMPLES_PER_HOUR): HourCrowding[] {
  const byHour = new Map(rows.map((row) => [row.hour, row]));
  return Array.from({ length: 24 }, (_, hour) => {
    const row = byHour.get(hour);
    if (!row || row.samples < minSamples) {
      return { hour, occupancy: null, level: 'unknown', samples: row?.samples ?? 0 };
    }
    return {
      hour,
      occupancy: Math.round(row.occupancy * 100) / 100,
      level: levelForRatio(row.occupancy),
      samples: row.samples,
    };
  });
}
