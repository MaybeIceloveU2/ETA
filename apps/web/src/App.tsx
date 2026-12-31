import { useMemo, useState } from 'react';
import { useArrivals, useLiveVehicles, useNetwork, useNow } from './api';
import { LiveMap } from './components/LiveMap';
import { VehiclePanel } from './components/VehiclePanel';
import { useAppliedTheme, useThemeChoice } from './lib/theme';
import { useWeather } from './lib/weather';

export function App() {
  const network = useNetwork();
  const live = useLiveVehicles();
  const now = useNow();
  const [themeChoice, setThemeChoice] = useThemeChoice();
  const weather = useWeather(themeChoice === 'weather');
  const theme = useAppliedTheme(themeChoice, weather.look?.theme);
  const effect = themeChoice === 'weather' ? (weather.look?.effect ?? 'none') : 'none';
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const arrivals = useArrivals(selectedStopId);
  const [focusRequest, setFocusRequest] = useState(0);
  const [expanded, setExpanded] = useState(false);

  const vehicleList = useMemo(
    () => [...live.vehicles.values()].sort((a, b) => a.label.localeCompare(b.label)),
    [live.vehicles],
  );

  if (network.status === 'error') {
    return (
      <main className="fullscreen-message">
        <h1>The timetable data could not be loaded</h1>
        <p>{network.message}. Check that the API is running on port 3000, then reload this page.</p>
      </main>
    );
  }

  const routes = network.status === 'ready' ? network.data.routes : [];
  const stops = network.status === 'ready' ? network.data.stops : [];

  // A vehicle and a stop are never selected at the same time
  const selectVehicle = (id: string | null) => {
    setSelectedId(id);
    if (id) setSelectedStopId(null);
  };
  const selectStop = (id: string | null) => {
    setSelectedStopId(id);
    if (id) setSelectedId(null);
  };

  return (
    <main className="app">
      {/* shortcut: a new theme rebuilds the map (style + layers) and resets the view. Weather mode
          does this at sunrise and sunset; switch to setStyle if that starts to annoy */}
      <LiveMap
        key={theme}
        theme={theme}
        routes={routes}
        stops={stops}
        vehicles={live.vehicles}
        selectedId={selectedId}
        selectedStopId={selectedStopId}
        focusRequest={focusRequest}
        onSelect={selectVehicle}
        onSelectStop={selectStop}
      />
      {effect !== 'none' && (
        <div className={`weather-fx weather-fx--${effect}`} aria-hidden="true" />
      )}
      <VehiclePanel
        routes={routes}
        stops={stops}
        vehicles={vehicleList}
        connection={live.connection}
        lastUpdateAt={live.lastUpdateAt}
        now={now}
        selectedId={selectedId}
        onSelect={(id) => {
          selectVehicle(id);
          setFocusRequest((n) => n + 1);
        }}
        onClearSelection={() => setSelectedId(null)}
        selectedStop={stops.find((s) => s.id === selectedStopId)}
        arrivals={arrivals}
        onSelectStop={selectStop}
        expanded={expanded}
        onToggle={() => setExpanded((e) => !e)}
        themeChoice={themeChoice}
        onThemeChange={setThemeChoice}
        weather={weather}
      />
    </main>
  );
}
