# web

Passenger map (UC004, UC003) and arrivals at a stop (UC002): React 19 + Vite + MapLibre GL JS 6.
Admin area at `/admin/` (FR6, FR7): a second Vite page that does not load MapLibre.

```bash
npm run dev:web          # from repo root → http://localhost:5173 (API must run on :3000)
```

In development Vite forwards `/api` and `/socket.io` to the API, so the browser only talks to one
origin. Environment variables (optional):

| Variable       | Default     |                                     |
| -------------- | ----------- | ----------------------------------- |
| `VITE_API_URL` | same origin | API base URL when it runs elsewhere |

The admin always calls the API on its own origin: the session cookie is `SameSite=Strict` and
`Path=/api`, so in production serve the web app and `/api` behind one reverse proxy.
| `VITE_MAP_STYLE` | OpenFreeMap positron | Any MapLibre style URL |

| File                             | Responsibility                                                  |
| -------------------------------- | --------------------------------------------------------------- |
| `api.ts`                         | REST loading and the Socket.IO live connection                  |
| `components/LiveMap.tsx`         | MapLibre layers for routes, stops and vehicles; smooth movement |
| `components/VehiclePanel.tsx`    | Vehicles by line, selected-vehicle details                      |
| `components/StopArrivals.tsx`    | Departure board for a selected stop (UC002)                     |
| `components/CrowdingHistory.tsx` | How full the selected vehicle's line usually is, per hour       |
| `components/StopSearch.tsx`      | Find a stop by name, for keyboard use without the map           |
| `components/FeedbackForm.tsx`    | Anonymous feedback (UC001), with the selected line or stop      |
| `lib/feedback.ts`                | Feedback checks, request body and error wording                 |
| `lib/motion.ts`                  | Gliding between position updates                                |
| `lib/format.ts`                  | Wording, destination, badge contrast                            |
| `lib/prefs.ts`                   | Panel width and hidden list, kept between visits                |
| `lib/theme.ts`                   | Light / dark / auto / weather theme                             |
| `lib/weather.ts`                 | Weather look: Open-Meteo, location rounded to ~1 km             |
| `admin/AdminApp.tsx`             | Admin login, logged-in state, logout                            |
| `admin/session.ts`               | `/api/auth` calls and login error wording                       |
| `admin/VehiclesScreen.tsx`       | Fleet list, add, edit, switch off and on, delete                |
| `admin/RoutesScreen.tsx`         | Line names, colour, shown or hidden for passengers              |
| `admin/FeedbackScreen.tsx`       | Passenger feedback: filter by status and line, change status    |
| `admin/adminApi.ts`              | `/api/admin` calls, field names in the forms' words             |

Crowding is shown three ways (ring colour, people icons, words) so it never relies on colour alone.
