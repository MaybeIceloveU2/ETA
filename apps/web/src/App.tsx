import { useMemo, useState } from 'react';
import { useArrivals, useLiveVehicles, useNetwork, useNow } from './api';
import { LiveMap } from './components/LiveMap';
import { VehiclePanel } from './components/VehiclePanel';
import { useTheme } from './lib/theme';

export function App() {
  const network = useNetwork();
  const live = useLiveVehicles();
  const now = useNow();
  const { choice: themeChoice, setChoice: setThemeChoice, theme } = useTheme();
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
      {/* shortcut: a new theme rebuilds the map (style + layers) and resets the view; switch with
          setStyle if themes start changing on their own, e.g. by time of day */}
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
      />
    </main>
  );
}
