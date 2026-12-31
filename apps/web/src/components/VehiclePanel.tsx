import type { ArrivalsState, Connection } from '../api';
import { destination, isSignalLost, movement, secondsAgo } from '../lib/format';
import type { LiveVehicle, Route, Stop } from '../types';
import { LineBadge } from './LineBadge';
import { Occupancy } from './Occupancy';
import { StopArrivals } from './StopArrivals';
import { StopSearch } from './StopSearch';

interface Props {
  routes: Route[];
  stops: Stop[];
  vehicles: LiveVehicle[];
  connection: Connection;
  lastUpdateAt: string | null;
  now: number;
  selectedId: string | null;
  onSelect: (vehicleId: string) => void;
  onClearSelection: () => void;
  selectedStop: Stop | undefined;
  arrivals: ArrivalsState;
  onSelectStop: (stopId: string | null) => void;
  expanded: boolean;
  onToggle: () => void;
}

const CONNECTION_TEXT: Record<Connection, string> = {
  connecting: 'Connecting',
  live: 'Live',
  offline: 'Offline, reconnecting',
};

export function VehiclePanel(props: Props) {
  const {
    routes,
    stops,
    vehicles,
    connection,
    lastUpdateAt,
    now,
    selectedId,
    onSelect,
    onClearSelection,
    selectedStop,
    arrivals,
    onSelectStop,
    expanded,
    onToggle,
  } = props;
  const routeById = new Map(routes.map((r) => [r.id, r]));
  const selected = vehicles.find((v) => v.vehicleId === selectedId);

  // Group by line, in the order the API returns routes (by mode, then line number)
  const groups = routes
    .map((route) => ({ route, list: vehicles.filter((v) => v.routeId === route.id) }))
    .filter((g) => g.list.length > 0);
  const unassigned = vehicles.filter((v) => !v.routeId || !routeById.has(v.routeId));

  return (
    <aside className={`panel ${expanded ? 'is-expanded' : ''}`} aria-label="Vehicles">
      <button className="panel__handle" onClick={onToggle} aria-expanded={expanded}>
        <span className="visually-hidden">{expanded ? 'Collapse list' : 'Expand list'}</span>
      </button>

      <header className="panel__header">
        <h1 className="brand">
          <span className="stop-sign" aria-hidden="true">
            H
          </span>
          Potsdam Live
        </h1>
        <p className={`status status--${connection}`} aria-live="polite">
          <span className="status__dot" aria-hidden="true" />
          <span>
            {connection === 'live'
              ? `Live, updated ${secondsAgo(lastUpdateAt, now)}`
              : CONNECTION_TEXT[connection]}
          </span>
        </p>
        <StopSearch stops={stops} onSelect={onSelectStop} />
      </header>

      {selectedStop && (
        <StopArrivals
          stop={selectedStop}
          arrivals={arrivals}
          routeById={routeById}
          now={now}
          onSelectVehicle={onSelect}
          onClose={() => onSelectStop(null)}
        />
      )}

      {selected && (
        <section className="detail" aria-label={`Selected vehicle ${selected.label}`}>
          <div className="detail__top">
            <LineBadge route={selected.routeId ? routeById.get(selected.routeId) : undefined} />
            <p className="detail__dest">
              <span className="detail__to">to</span>{' '}
              {destination(
                selected,
                selected.routeId ? routeById.get(selected.routeId) : undefined,
              )}
            </p>
            <button className="detail__close" onClick={onClearSelection}>
              Close
            </button>
          </div>
          <dl className="detail__facts">
            <div>
              <dt>Vehicle</dt>
              <dd>{selected.label}</dd>
            </div>
            <div>
              <dt>Speed</dt>
              <dd>{movement(selected, now)}</dd>
            </div>
            <div>
              <dt>On board</dt>
              <dd>
                {selected.passengerCount ?? '–'} of {selected.capacity}
              </dd>
            </div>
          </dl>
          <Occupancy level={selected.crowding} />
          <p className="detail__seen">Position updated {secondsAgo(selected.recordedAt, now)}</p>
        </section>
      )}

      <div className="panel__list">
        {vehicles.length === 0 ? (
          <p className="empty">
            {connection === 'live'
              ? 'No vehicles are reporting right now. Start the simulator with npm run sim.'
              : 'Waiting for the live connection…'}
          </p>
        ) : (
          [...groups, ...(unassigned.length ? [{ route: undefined, list: unassigned }] : [])].map(
            ({ route, list }) => (
              <section key={route?.id ?? 'none'} className="line">
                <h2 className="line__title">
                  <LineBadge route={route} />
                  <span>
                    {route ? `${route.startPoint} – ${route.endPoint}` : 'Not assigned to a line'}
                  </span>
                </h2>
                <ul className="line__vehicles">
                  {list.map((v) => (
                    <li key={v.vehicleId}>
                      <button
                        className={`vehicle ${v.vehicleId === selectedId ? 'is-selected' : ''} ${isSignalLost(v, now) ? 'is-lost' : ''}`}
                        onClick={() => onSelect(v.vehicleId)}
                        aria-pressed={v.vehicleId === selectedId}
                      >
                        <span className="vehicle__dest">
                          <span className="vehicle__arrow" aria-hidden="true">
                            ›
                          </span>
                          {destination(v, route)}
                        </span>
                        <span className="vehicle__meta">
                          {v.label}, {movement(v, now)}
                        </span>
                        <Occupancy level={v.crowding} compact />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ),
          )
        )}
      </div>

      <footer className="panel__footer">
        Demo data: simulated vehicles on sample routes. Map © OpenStreetMap contributors,
        OpenFreeMap.
      </footer>
    </aside>
  );
}
