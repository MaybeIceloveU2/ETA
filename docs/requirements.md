# Requirements

Condensed from the original course documents (Proposal + SRS v1.0, team "ETA squad", SE 01,
University of Europe for Applied Sciences). IDs are kept so code, tests and issues can reference
them.

## Actors

| Actor             | Description                                                                     |
| ----------------- | ------------------------------------------------------------------------------- |
| Passenger         | Views live positions, ETA and crowding; sends feedback                          |
| Admin (Organizer) | Manages fleet, routes, schedules; reviews feedback                              |
| Vehicle device    | GPS tracker + passenger counter on board — **simulated** in this implementation |

## Functional requirements

| ID  | Requirement                                             | Use case | Status                                            |
| --- | ------------------------------------------------------- | -------- | ------------------------------------------------- |
| FR1 | Passengers can submit feedback about the service        | UC001    | planned (week 6)                                  |
| FR2 | Show ETA of vehicles for a selected stop                | UC002    | ✅ week 4                                         |
| FR3 | Show crowding level of each vehicle in real time        | UC003    | ✅ live (map + panel) + usual per hour            |
| FR4 | Show real-time vehicle locations on a map               | UC004    | ✅ week 2–3                                       |
| FR5 | Receive and process GPS + passenger count from vehicles | UC005    | ✅ week 2                                         |
| FR6 | Admin can add / edit / delete vehicles                  | UC006    | ✅ week 5 (delete only without history)           |
| FR7 | Admin can define and modify routes and schedules        | UC008    | routes ✅ (GTFS import + admin) · schedules later |
| FR8 | Admin can view and update the status of feedback        | UC007    | planned (week 6)                                  |

## Non-functional requirements

| ID     | Requirement                                                                  | How it will be verified                                                              |
| ------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| NFR1.1 | Passenger map updates within **5 s** of the server receiving GPS data        | ✅ e2e test asserts < 5 s (≈10 ms locally); load test in week 7                      |
| NFR1.2 | ETA computed and returned in **< 2 s**                                       | ✅ e2e test asserts < 2 s (≈3 ms locally with 8 vehicles)                            |
| NFR2.1 | Only admins can manage fleet and routes (role-based access)                  | ✅ e2e: every admin endpoint answers 401 without a session, 403 for a passenger      |
| NFR3.2 | Crowding and ETA use clear visual indicators (colour-coded)                  | ✅ crowding: colour + icons + words · ETA: At stop / Leaving / min, colour + word    |
| NFR4.1 | Availability target during service hours                                     | Out of scope for a portfolio deployment — `/health` endpoint provided for monitoring |
| —      | Check a stop's ETA within 3 clicks from the main screen                      | ✅ 1 click on the map, or search by name                                             |
| —      | Modular design (4 modules: ingest, ETA, passenger display, route management) | NestJS module boundaries                                                             |

## Changes from the original documents

The class documents had a few inconsistencies. This implementation resolves them as follows:

| Original                                                                                | Change                                   | Reason                                                             |
| --------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------ |
| Driver connected to "Monitor User Feedback" and "Manage Routes" in the use case diagram | Removed                                  | Those are admin-only tasks (matches NFR2.1)                        |
| UC005 actors: "GPS Tracker, Passenger Count Data"                                       | Actor = vehicle device                   | Data is not an actor                                               |
| UC006–UC008 tables titled "View Real-Time Bus Location"                                 | Titles corrected                         | Copy-paste error                                                   |
| Figure 2.10 reused the feedback sequence diagram for UC005                              | Redrawn from the implementation (README) | Wrong diagram                                                      |
| Availability 99.9 % (proposal) vs 99.5 % (SRS)                                          | Not targeted                             | Not meaningful for a free-tier deployment                          |
| Comparison table said Google Maps has passenger-density info, text said it does not     | —                                        | Noted only; not relevant to the implementation                     |
| Hardware GPS trackers and counting sensors                                              | Simulator                                | No hardware available; the simulator sends the same message format |
| Native mobile app                                                                       | Responsive PWA                           | One codebase for a solo developer; still mobile-first              |
