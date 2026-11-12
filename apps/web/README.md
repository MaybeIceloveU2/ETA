# web

Passenger map (UC004, UC003): React 19 + Vite + MapLibre GL JS 6.

```bash
npm run dev:web          # from repo root → http://localhost:5173 (API must run on :3000)
```

In development Vite forwards `/api` and `/socket.io` to the API, so the browser only talks to one
origin. Environment variables (optional):

| Variable         | Default              |                                     |
| ---------------- | -------------------- | ----------------------------------- |
| `VITE_API_URL`   | same origin          | API base URL when it runs elsewhere |
| `VITE_MAP_STYLE` | OpenFreeMap positron | Any MapLibre style URL              |

| File                          | Responsibility                                                  |
| ----------------------------- | --------------------------------------------------------------- |
| `api.ts`                      | REST loading and the Socket.IO live connection                  |
| `components/LiveMap.tsx`      | MapLibre layers for routes, stops and vehicles; smooth movement |
| `components/VehiclePanel.tsx` | Vehicles by line, selected-vehicle details                      |
| `lib/motion.ts`               | Gliding between position updates                                |
| `lib/format.ts`               | Wording, destination, badge contrast                            |

Crowding is shown three ways (ring colour, people icons, words) so it never relies on colour alone.
