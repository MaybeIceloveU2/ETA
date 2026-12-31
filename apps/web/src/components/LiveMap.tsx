import {
  GeoJSONSource,
  GPUInitializationError,
  LngLatBounds,
  Map as MapLibreMap,
  NavigationControl,
  setWorkerUrl,
  type StyleSpecification,
} from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { isSignalLost, routeColor } from '../lib/format';
import { isSettled, positionAt, retarget, type Track } from '../lib/motion';
import type { Theme } from '../lib/theme';
import type { CrowdingLevel, LiveVehicle, Route, Stop } from '../types';

// MapLibre 6 with a bundler: tell it where Vite put the worker file
setWorkerUrl(workerUrl);

/** Free vector tiles, no API key. VITE_MAP_STYLE overrides both themes. */
const STYLE_URL: Record<Theme, string> = {
  light: import.meta.env.VITE_MAP_STYLE ?? 'https://tiles.openfreemap.org/styles/positron',
  dark: import.meta.env.VITE_MAP_STYLE ?? 'https://tiles.openfreemap.org/styles/dark',
};

/** Map colours that sit on the base map, so they change with the theme. */
const MAP_INK: Record<
  Theme,
  { ground: string; casing: string; label: string; halo: string; shade: string }
> = {
  light: {
    ground: '#e9edf2',
    casing: '#ffffff',
    label: '#14213d',
    halo: '#ffffff',
    shade: '#14213d',
  },
  dark: {
    ground: '#1c1d20',
    casing: '#2b2d31',
    label: '#f1f2f4',
    halo: '#1c1d20',
    shade: '#ffffff',
  },
};
const POTSDAM: [number, number] = [13.058, 52.4];

/** Used when the tile server cannot be reached: routes and vehicles still work on a plain background. */
function offlineStyle(theme: Theme): StyleSpecification {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {},
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': MAP_INK[theme].ground },
      },
    ],
  };
}

const CROWDING_COLOR: Record<CrowdingLevel, string> = {
  low: '#2e9e5b',
  medium: '#e8a317',
  high: '#d7263d',
  unknown: '#8a94a6',
};

/** Space the panel covers: on the left on wide screens, at the bottom on phones (see styles.css). */
function panelPadding() {
  const none = { top: 0, right: 0, bottom: 0, left: 0 };
  const rect = document.querySelector('.panel')?.getBoundingClientRect();
  if (!rect) return none;
  const phone = window.matchMedia('(max-width: 720px)').matches;
  return phone
    ? { ...none, bottom: Math.max(0, Math.round(window.innerHeight - rect.top)) }
    : { ...none, left: Math.round(rect.right) };
}

/** OpenFreeMap "dark" is near-black; lift it to the greys of the panel. Unknown layer ids are skipped. */
const DARK_GREYS: Record<string, [property: string, colour: string]> = {
  background: ['background-color', '#232529'],
  landuse_residential: ['fill-color', '#272a2e'],
  landcover_wood: ['fill-color', '#262c28'],
  landuse_park: ['fill-color', '#262c28'],
  water: ['fill-color', '#1a2630'],
  waterway: ['line-color', '#1a2630'],
  building: ['fill-color', '#2e3035'],
  highway_minor: ['line-color', '#34373d'],
  highway_major_inner: ['line-color', '#3c3f46'],
  highway_major_subtle: ['line-color', '#3c3f46'],
  highway_motorway_subtle: ['line-color', '#3c3f46'],
};

async function loadStyle(theme: Theme): Promise<string | StyleSpecification> {
  try {
    const response = await fetch(STYLE_URL[theme], { signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error(String(response.status));
    const style = (await response.json()) as StyleSpecification;
    if (theme === 'dark') {
      for (const layer of style.layers) {
        const grey = DARK_GREYS[layer.id];
        if (grey && 'paint' in layer) (layer.paint as Record<string, unknown>)[grey[0]] = grey[1];
      }
    }
    return style;
  } catch {
    console.warn('Map tiles unavailable, using a plain background');
    return offlineStyle(theme);
  }
}

/** White arrow drawn once into a canvas; SDF lets the map recolour and rotate it per vehicle. */
function headingArrow(): ImageData {
  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(size / 2, 9);
  ctx.lineTo(size - 13, size - 11);
  ctx.lineTo(size / 2, size - 18);
  ctx.lineTo(13, size - 11);
  ctx.closePath();
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

interface Props {
  theme: Theme;
  routes: Route[];
  stops: Stop[];
  vehicles: Map<string, LiveVehicle>;
  selectedId: string | null;
  selectedStopId: string | null;
  /** Incremented when the list asks the map to fly to the selected vehicle */
  focusRequest: number;
  onSelect: (vehicleId: string | null) => void;
  onSelectStop: (stopId: string | null) => void;
}

/** Stop circles are only 2.5 px wide when zoomed out, so a click counts within this many pixels. */
const STOP_HIT_PX = 10;

export function LiveMap(props: Props) {
  const { routes, stops, vehicles, selectedId, selectedStopId, focusRequest } = props;
  const ink = MAP_INK[props.theme]; // fixed for this map: App remounts it when the theme changes
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const tracks = useRef(new Map<string, Track>());
  const latest = useRef(vehicles);
  const frame = useRef(0);
  const onSelectRef = useRef(props.onSelect);
  onSelectRef.current = props.onSelect;
  const onSelectStopRef = useRef(props.onSelectStop);
  onSelectStopRef.current = props.onSelectStop;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;

  const routeById = useRef(new Map<string, Route>());
  routeById.current = new Map(routes.map((r) => [r.id, r]));

  // ---- create the map once ----
  useEffect(() => {
    let disposed = false;
    let map: MapLibreMap | undefined;

    loadStyle(props.theme).then((style) => {
      if (disposed || !container.current) return;
      try {
        map = new MapLibreMap({ container: container.current, style, center: POTSDAM, zoom: 12.6 });
      } catch (error) {
        setFailure(
          error instanceof GPUInitializationError
            ? 'This browser cannot draw the map (WebGL2 is turned off or unsupported).'
            : 'The map could not start.',
        );
        return;
      }
      mapRef.current = map;
      map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
      // Keep the map's visual centre in the part not covered by the panel / bottom sheet
      const applyPadding = () => map!.setPadding(panelPadding());
      applyPadding();
      map.on('resize', applyPadding);
      // The panel can be resized, hidden or (on phones) expanded
      const panel = document.querySelector('.panel');
      if (panel) new ResizeObserver(applyPadding).observe(panel);

      map.on('load', () => {
        const m = map!;
        m.addImage('heading-arrow', headingArrow(), { sdf: true, pixelRatio: 2 });
        const empty = { type: 'FeatureCollection', features: [] } as FeatureCollection;
        m.addSource('routes', { type: 'geojson', data: empty });
        m.addSource('stops', { type: 'geojson', data: empty });
        m.addSource('vehicles', { type: 'geojson', data: empty });

        m.addLayer({
          id: 'route-casing',
          type: 'line',
          source: 'routes',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ink.casing,
            'line-width': ['interpolate', ['linear'], ['zoom'], 11, 4, 16, 10],
          },
        });
        m.addLayer({
          id: 'route-line',
          type: 'line',
          source: 'routes',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 16, 6],
          },
        });
        m.addLayer({
          id: 'stop-selected',
          type: 'circle',
          source: 'stops',
          filter: ['==', ['get', 'id'], ''],
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 9, 16, 15],
            'circle-color': '#00843d',
            'circle-opacity': 0.22,
            'circle-stroke-color': '#00843d',
            'circle-stroke-width': 2,
          },
        });
        // Stops look like German "Haltestelle" signs: green ring on signal yellow
        m.addLayer({
          id: 'stops',
          type: 'circle',
          source: 'stops',
          paint: {
            'circle-color': '#ffd100',
            'circle-stroke-color': '#00843d',
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 2.5, 16, 7],
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 16, 2.5],
          },
        });
        m.addLayer({
          id: 'stop-labels',
          type: 'symbol',
          source: 'stops',
          minzoom: 14,
          layout: {
            'text-field': ['get', 'name'],
            'text-font': ['Noto Sans Regular'],
            'text-size': 12,
            'text-offset': [0, 1.1],
            'text-anchor': 'top',
            'text-optional': true,
          },
          paint: { 'text-color': ink.label, 'text-halo-color': ink.halo, 'text-halo-width': 1.5 },
        });
        m.addLayer({
          id: 'vehicle-selected',
          type: 'circle',
          source: 'vehicles',
          filter: ['==', ['get', 'selected'], true],
          paint: { 'circle-radius': 21, 'circle-color': ink.shade, 'circle-opacity': 0.16 },
        });
        // Outer ring = crowding, inner disc = line colour, arrow = direction of travel
        m.addLayer({
          id: 'vehicle-ring',
          type: 'circle',
          source: 'vehicles',
          paint: {
            'circle-radius': 13,
            'circle-color': ['get', 'ring'],
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 2,
            'circle-opacity': ['case', ['get', 'lost'], 0.35, 1],
            'circle-stroke-opacity': ['case', ['get', 'lost'], 0.35, 1],
          },
        });
        m.addLayer({
          id: 'vehicle-body',
          type: 'circle',
          source: 'vehicles',
          paint: {
            'circle-radius': 9,
            'circle-color': ['get', 'color'],
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 1.5,
            'circle-opacity': ['case', ['get', 'lost'], 0.35, 1],
          },
        });
        m.addLayer({
          id: 'vehicle-heading',
          type: 'symbol',
          source: 'vehicles',
          filter: ['has', 'heading'],
          layout: {
            'icon-image': 'heading-arrow',
            'icon-size': 0.62,
            'icon-rotate': ['get', 'heading'],
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: { 'icon-color': '#ffffff' },
        });

        const vehicleLayers = ['vehicle-ring', 'vehicle-body'];
        m.on('click', (e) => {
          // A vehicle under the pointer wins over a stop
          const vehicle = m.queryRenderedFeatures(e.point, { layers: vehicleLayers })[0];
          if (vehicle) return onSelectRef.current(String(vehicle.properties.id));
          const { x, y } = e.point;
          const box: [[number, number], [number, number]] = [
            [x - STOP_HIT_PX, y - STOP_HIT_PX],
            [x + STOP_HIT_PX, y + STOP_HIT_PX],
          ];
          const nearest = m
            .queryRenderedFeatures(box, { layers: ['stops'] })
            .map((f) => {
              const p = m.project((f.geometry as GeoJSON.Point).coordinates as [number, number]);
              return { id: String(f.properties.id), gap: Math.hypot(p.x - x, p.y - y) };
            })
            .sort((a, b) => a.gap - b.gap)[0];
          if (nearest) return onSelectStopRef.current(nearest.id);
          onSelectRef.current(null);
          onSelectStopRef.current(null);
        });
        for (const layer of [...vehicleLayers, 'stops']) {
          m.on('mouseenter', layer, () => (m.getCanvas().style.cursor = 'pointer'));
          m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''));
        }
        setReady(true);
      });
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(frame.current);
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  // ---- routes & stops ----
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const lines = routes.filter((r) => r.geometry);
    (map.getSource('routes') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: lines.map((r) => ({
        type: 'Feature',
        geometry: r.geometry!,
        properties: { id: r.id, color: routeColor(r) },
      })),
    });
    (map.getSource('stops') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: stops.map((s) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        properties: { id: s.id, name: s.name },
      })),
    });
    if (lines.length > 0) {
      const bounds = new LngLatBounds();
      for (const r of lines) for (const c of r.geometry!.coordinates) bounds.extend(c);
      map.fitBounds(bounds, {
        padding: { top: 72, right: 72, bottom: 48, left: 48 }, // room for the zoom buttons
        maxZoom: 14,
        duration: 0,
      });
    }
  }, [ready, routes, stops]);

  // ---- highlight the selected stop ----
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.setFilter('stop-selected', ['==', ['get', 'id'], selectedStopId ?? '']);
  }, [ready, selectedStopId]);

  // ---- vehicles: start a glide for every vehicle that reported something new ----
  useEffect(() => {
    latest.current = vehicles;
    const now = performance.now();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const v of vehicles.values()) {
      const track = tracks.current.get(v.vehicleId);
      const target = { lat: v.lat, lon: v.lon };
      if (track && track.to.lat === target.lat && track.to.lon === target.lon) continue;
      const gap = track ? now - track.startedAt : 0;
      tracks.current.set(v.vehicleId, retarget(reduceMotion ? undefined : track, target, now, gap));
    }
    for (const id of tracks.current.keys()) if (!vehicles.has(id)) tracks.current.delete(id);
    if (ready) startAnimation();
  }, [vehicles, ready, selectedId]);

  function draw(now: number) {
    const map = mapRef.current;
    const source = map?.getSource('vehicles') as GeoJSONSource | undefined;
    if (!source) return false;
    const wall = Date.now();
    let moving = false;
    const features: Feature[] = [];
    for (const v of latest.current.values()) {
      const track = tracks.current.get(v.vehicleId);
      if (!track) continue;
      if (!isSettled(track, now)) moving = true;
      const p = positionAt(track, now);
      const color = routeColor(v.routeId ? routeById.current.get(v.routeId) : undefined);
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: {
          id: v.vehicleId,
          color,
          ring: CROWDING_COLOR[v.crowding],
          lost: isSignalLost(v, wall),
          selected: v.vehicleId === selectedRef.current,
          ...(v.heading === null ? {} : { heading: v.heading }),
        },
      });
    }
    void source.setData({ type: 'FeatureCollection', features });
    return moving;
  }

  function startAnimation() {
    cancelAnimationFrame(frame.current);
    const loop = () => {
      if (draw(performance.now())) frame.current = requestAnimationFrame(loop);
    };
    frame.current = requestAnimationFrame(loop);
  }

  // ---- fly to a vehicle picked from the list ----
  useEffect(() => {
    if (!focusRequest || !selectedId) return;
    const track = tracks.current.get(selectedId);
    const map = mapRef.current;
    if (!track || !map) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.easeTo({
      center: [track.to.lon, track.to.lat],
      zoom: Math.max(map.getZoom(), 14.5),
      duration: reduceMotion ? 0 : 700,
    });
  }, [focusRequest]);

  return (
    <div className="map" ref={container} role="region" aria-label="Map of live vehicle positions">
      {failure && <p className="map__failure">{failure}</p>}
    </div>
  );
}
