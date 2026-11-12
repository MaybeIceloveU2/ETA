import { useMemo, useState } from 'react';
import { useLiveVehicles, useNetwork, useNow } from './api';
import { LiveMap } from './components/LiveMap';
import { VehiclePanel } from './components/VehiclePanel';

export function App() {
  const network = useNetwork();
  const live = useLiveVehicles();
  const now = useNow();
  const [selectedId, setSelectedId] = useState<string | null>(null);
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

  return (
    <main className="app">
      <LiveMap
        routes={routes}
        stops={stops}
        vehicles={live.vehicles}
        selectedId={selectedId}
        focusRequest={focusRequest}
        onSelect={setSelectedId}
      />
      <VehiclePanel
        routes={routes}
        vehicles={vehicleList}
        connection={live.connection}
        lastUpdateAt={live.lastUpdateAt}
        now={now}
        selectedId={selectedId}
        onSelect={(id) => {
          setSelectedId(id);
          setFocusRequest((n) => n + 1);
        }}
        onClearSelection={() => setSelectedId(null)}
        expanded={expanded}
        onToggle={() => setExpanded((e) => !e)}
      />
    </main>
  );
}
