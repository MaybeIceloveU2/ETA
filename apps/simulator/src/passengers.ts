import { intBetween, type Rng } from './random.js';

/**
 * How busy the network is at a given hour (0–1). Two commuter peaks, a quieter middle of the
 * day and almost empty nights — enough to make the crowding colours change during a demo.
 */
export function demandFactor(hour: number): number {
  const peak = (center: number, width: number) =>
    Math.exp(-((hour - center) ** 2) / (2 * width ** 2));
  const value = 0.15 + 0.85 * Math.max(peak(8, 1.2), peak(17, 1.5)) + 0.25 * peak(13, 2);
  return Math.min(1, value);
}

export interface StopEvent {
  /** Passengers on board when the vehicle arrives */
  load: number;
  capacity: number;
  /** 0–1, see demandFactor */
  demand: number;
  /** At the last stop everyone gets off */
  isTerminus: boolean;
  /** At the first stop nobody is on board yet and more people wait */
  isOrigin: boolean;
}

/** Passengers on board after one stop: some alight, then some board (never above capacity). */
export function exchangePassengers(event: StopEvent, rng: Rng): number {
  if (event.isTerminus) return 0;

  const alighting = Math.round(event.load * (0.1 + rng() * 0.25));
  const afterAlighting = event.load - alighting;

  const maxWaiting = Math.round(event.capacity * (event.isOrigin ? 0.5 : 0.25) * event.demand);
  const waiting = intBetween(rng, 0, Math.max(0, maxWaiting));
  const freeSpace = event.capacity - afterAlighting;

  return afterAlighting + Math.min(waiting, freeSpace);
}
