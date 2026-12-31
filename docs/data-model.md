# Data model

Source of truth: [`apps/api/src/db/schema.ts`](../apps/api/src/db/schema.ts). Migrations are in
[`apps/api/drizzle/`](../apps/api/drizzle).

```mermaid
erDiagram
    routes ||--o{ route_stops : "visits (ordered)"
    stops  ||--o{ route_stops : "served by"
    routes ||--o{ trips : "runs as"
    vehicles ||--o{ trips : "operates"
    drivers  |o--o{ trips : "drives"
    vehicles ||--o{ gps_logs : "reports"
    trips    |o--o{ gps_logs : "during"
    routes   |o--o{ gps_logs : "reported on"
    users    |o--o{ feedback : "writes"

    routes {
        text id PK "GTFS route_id"
        text short_name "e.g. 96"
        route_type type "bus | tram"
        geometry geometry "LineString 4326"
        real total_distance_m
    }
    stops {
        text id PK "GTFS stop_id"
        text name
        double lat
        double lon
        geometry location "generated Point 4326"
    }
    route_stops {
        text route_id PK
        smallint direction PK "0 out, 1 in"
        int sequence PK
        text stop_id FK
    }
    vehicles {
        uuid id PK
        text label UK "BUS-101"
        text plate_number UK
        int capacity
        int current_load
        text tracker_id UK
    }
    drivers {
        uuid id PK
        text full_name
        text license_no UK
    }
    trips {
        uuid id PK
        timestamptz start_time
        timestamptz end_time
        trip_status status
    }
    gps_logs {
        bigserial id PK
        text route_id FK "as reported"
        smallint direction "0 out, 1 in"
        timestamptz recorded_at
        double lat
        double lon
        real speed_kmh
        int passenger_count
    }
    users {
        uuid id PK
        text email UK
        text password_hash
        user_role role "admin | passenger"
    }
    feedback {
        uuid id PK
        feedback_category category
        text comment
        feedback_status status
    }
```

## Differences from the SRS domain model (Figure 2.3)

1. **Route ↔ Stop is many-to-many.** The SRS drew Stop as a part of a single Route (composition).
   In real networks one stop is served by many lines — Potsdam Hauptbahnhof serves dozens — so
   `route_stops` stores the ordered stop list per route and direction.
2. **Passenger count lives on `gps_logs`.** The vehicle reports location and occupancy together
   (UC005), so both are stored in the same row. `vehicles.current_load` keeps the latest value.
3. **`users` and `feedback` added.** UC001, UC007 and the login preconditions need them, but they
   were missing from the diagram.
4. **`stops.location` is a generated column.** It is computed from `lat`/`lon` by PostgreSQL, so the
   two can never disagree, and it has a GiST index for "nearest stop" queries.
5. **`gps_logs` stores the reported route and direction.** `trip_id` is not filled yet, so without
   these two columns the history could not tell which line a reading belongs to. They are what
   travel times per route and direction (ETA, UC002) can later be learned from. Rows written
   before migration `0002` have them empty.
6. **Schedules (UC008) are not modelled yet.** Planned timetables (GTFS `stop_times`) will be added
   in week 5 together with the admin route editor.
