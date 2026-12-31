import type { ArrivalsState } from '../api';
import { arrivalText, secondsLeft } from '../lib/format';
import type { Route, Stop } from '../types';
import { LineBadge } from './LineBadge';
import { Occupancy } from './Occupancy';

interface Props {
  stop: Stop;
  arrivals: ArrivalsState;
  routeById: Map<string, Route>;
  now: number;
  onSelectVehicle: (vehicleId: string) => void;
  onClose: () => void;
}

/** Departure board for one stop (UC002): line, destination, time, crowding. */
export function StopArrivals({ stop, arrivals, routeById, now, onSelectVehicle, onClose }: Props) {
  const { status, data, receivedAt } = arrivals;
  const list = data?.arrivals ?? [];

  return (
    <section className="detail" aria-label={`Arrivals at ${stop.name}`}>
      <div className="detail__top">
        <span className="stop-sign" aria-hidden="true">
          H
        </span>
        <h2 className="detail__dest">{stop.name}</h2>
        <button className="detail__close" onClick={onClose}>
          Close
        </button>
      </div>

      <p className="arrivals__note" aria-live="polite">
        {status === 'loading' && 'Loading arrivals…'}
        {status === 'error' &&
          (data
            ? 'Could not refresh. These times may be outdated.'
            : 'Arrivals could not be loaded. Trying again in 10 s.')}
        {status === 'ready' && list.length === 0 && 'No vehicles on the way right now'}
      </p>

      {list.length > 0 && (
        <ol className={`arrivals ${status === 'error' ? 'is-stale' : ''}`}>
          {list.map((a) => (
            <li key={`${a.vehicleId}:${a.direction}`}>
              <button className="arrival" onClick={() => onSelectVehicle(a.vehicleId)}>
                <LineBadge route={routeById.get(a.routeId)} />
                <span className="arrival__dest">{a.destination}</span>
                <span className={`arrival__time arrival__time--${a.status}`}>
                  {arrivalText(a.status, secondsLeft(a.etaSeconds, receivedAt, now))}
                </span>
                <span className="arrival__meta">{a.label}</span>
                <Occupancy level={a.crowding} compact />
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
