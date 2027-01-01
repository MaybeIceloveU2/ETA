import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ArrivalsState, Connection } from '../api';
import { destination, isSignalLost, movement, secondsAgo } from '../lib/format';
import { readPref, writePref } from '../lib/prefs';
import type { ThemeChoice } from '../lib/theme';
import type { WeatherState } from '../lib/weather';
import type { LiveVehicle, Route, Stop } from '../types';
import { CrowdingHistory } from './CrowdingHistory';
import { FeedbackForm } from './FeedbackForm';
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
  themeChoice: ThemeChoice;
  onThemeChange: (choice: ThemeChoice) => void;
  weather: WeatherState;
}

const WIDE_SCREEN = '(min-width: 721px)';
const savedWidth = Number(readPref('panel-width')); // 0 or NaN when nothing is saved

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
    themeChoice,
    onThemeChange,
    weather,
  } = props;
  const [collapsed, setCollapsed] = useState(() => readPref('panel-collapsed') === '1');
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => writePref('panel-collapsed', collapsed ? '1' : '0'), [collapsed]);

  // Remember the width the user drags the panel to (CSS resize, wide screens only)
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const observer = new ResizeObserver(() => {
      if (window.matchMedia(WIDE_SCREEN).matches) {
        writePref('panel-width', String(Math.round(panel.offsetWidth)));
      }
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  const routeById = new Map(routes.map((r) => [r.id, r]));
  const selected = vehicles.find((v) => v.vehicleId === selectedId);

  // Group by line, in the order the API returns routes (by mode, then line number)
  const groups = routes
    .map((route) => ({ route, list: vehicles.filter((v) => v.routeId === route.id) }))
    .filter((g) => g.list.length > 0);
  const unassigned = vehicles.filter((v) => !v.routeId || !routeById.has(v.routeId));

  return (
    <aside
      ref={panelRef}
      className={`panel ${expanded ? 'is-expanded' : ''} ${collapsed ? 'is-collapsed' : ''}`}
      style={savedWidth > 0 ? ({ '--panel-width': `${savedWidth}px` } as CSSProperties) : undefined}
      aria-label="Vehicles"
    >
      <button
        className="panel__handle"
        onClick={() => (collapsed ? setCollapsed(false) : onToggle())}
        aria-expanded={expanded && !collapsed}
      >
        <span className="visually-hidden">
          {expanded && !collapsed ? 'Collapse list' : 'Expand list'}
        </span>
      </button>

      <header className="panel__header">
        <div className="panel__top">
          <h1 className="brand">
            <span className="stop-sign" aria-hidden="true">
              H
            </span>
            Potsdam Live
          </h1>
          <div className="panel__actions">
            <button
              className="panel__hide"
              onClick={() => {
                if (feedbackOpen) return setFeedbackOpen(false);
                setFeedbackOpen(true);
                setCollapsed(false);
                if (!expanded) onToggle(); // give the form room on a phone
              }}
              aria-pressed={feedbackOpen}
            >
              Feedback
            </button>
            <button
              className="panel__hide"
              onClick={() => setCollapsed((c) => !c)}
              aria-expanded={!collapsed}
              aria-controls="vehicle-list"
            >
              {collapsed ? 'Show list' : 'Hide list'}
            </button>
          </div>
        </div>
        <div className="panel__status-row">
          <p className={`status status--${connection}`} aria-live="polite">
            <span className="status__dot" aria-hidden="true" />
            <span>
              {connection === 'live'
                ? `Live, updated ${secondsAgo(lastUpdateAt, now)}`
                : CONNECTION_TEXT[connection]}
            </span>
          </p>
          <select
            className="theme-select"
            aria-label="Colour theme"
            value={themeChoice}
            onChange={(e) => onThemeChange(e.target.value as ThemeChoice)}
          >
            <option value="auto">Auto</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="weather">Weather</option>
          </select>
        </div>
        {themeChoice === 'weather' && <WeatherNote weather={weather} />}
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
          <CrowdingHistory routeId={selected.routeId} direction={selected.direction} now={now} />
        </section>
      )}

      {feedbackOpen && (
        <FeedbackForm
          route={selected?.routeId ? routeById.get(selected.routeId) : undefined}
          stop={selectedStop}
          hidden={collapsed}
          onClose={() => setFeedbackOpen(false)}
        />
      )}

      <div className="panel__list" id="vehicle-list" hidden={collapsed || feedbackOpen}>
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

function WeatherNote({ weather }: { weather: WeatherState }) {
  const { status, look, nearYou } = weather;
  return (
    <p className="weather-note" aria-live="polite">
      {status === 'ready' && look && `${look.label} ${nearYou ? 'near you' : 'in Potsdam'}. `}
      {status === 'loading' && 'Checking the weather… '}
      {status === 'error' && 'Weather unavailable, so the theme follows your system setting. '}
      Weather data:{' '}
      <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
        Open-Meteo
      </a>
    </p>
  );
}
