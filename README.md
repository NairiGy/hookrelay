# HookRelay

HookRelay shows how a webhook can time out even after its receiver has saved an order. Replay the failed delivery and inspect the two attempts against the single order saved in PostgreSQL.

## Architecture

See the [UI and documentation follow-ups](docs/UI-UX.md#follow-ups) for tracked changes that affect the dashboard or this diagram.

```mermaid
flowchart LR
    Browser["Browser dashboard"]

    subgraph RenderApp["Render · one Next.js service"]
        API["API routes<br/>Submit, inspect, replay, health"]
        Worker["Embedded BullMQ worker<br/>Sign, send, retry"]
        Sink["Built-in webhook receiver<br/>Verify and deduplicate"]
        SSE["SSE endpoint<br/>Push live updates"]
    end

    PG[("PostgreSQL<br/>Events, deliveries, attempts, orders")]
    Redis[("Redis-compatible store<br/>BullMQ jobs and Pub/Sub")]

    Browser -->|"Submit, replay, fetch snapshot"| API
    API -->|"Save delivery before enqueueing"| PG
    API -->|"Enqueue a delivery run"| Redis
        API -->|"Read session queued and scheduled jobs"| Redis
    Redis -->|"Dispatch job"| Worker
    Worker <-->|"Recover pending deliveries and record attempts"| PG
    Worker -->|"Signed HTTP request"| Sink
    Sink -->|"Save one order per event ID"| PG
    Worker -->|"Publish status changes"| Redis
    Redis -->|"Notify"| SSE
    SSE -->|"Refresh delivery feed"| Browser
```

## Tech stack

| Area                 | Tools                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| App                  | Node.js 22, TypeScript, Next.js App Router, React, Tailwind CSS                                                         |
| Data and delivery    | PostgreSQL 16, Drizzle ORM and Drizzle Kit, BullMQ 5, ioredis, Redis Pub/Sub                                            |
| Webhooks and updates | Node.js `crypto` for HMAC-SHA256 signing, Server-Sent Events for the live feed                                          |
| Local development    | Docker Compose with PostgreSQL and Redis                                                                                |
| Quality and CI       | Vitest, Playwright, type-aware ESLint, Prettier, GitHub Actions                                                         |
| Hosting              | Render Web Service, Render Postgres, Render Key Value. [Try the live demo](https://hookrelay-replay-at7j.onrender.com/) |

## Run locally

Use Node 22.22.0, npm and Docker Compose. Copy `.env.example` to `.env`, then run:

```sh
npm ci
docker compose -p hookrelay up -d --wait
npm run db:migrate
npm run dev
```

Open [localhost:3100](http://127.0.0.1:3100). Choose **Lost Ack**. After the five-second timeout, select the failed run in Delivery Runs and choose **Replay Original**. Select the replayed run to inspect its acknowledgment. Both runs show the same receiver order. **Replay as New Event** creates a distinct order. Delivery Runs updates live, and the architecture diagram shows the selected run’s path and session queue depth on the Redis Store card.

## How it works

The HTTP API commits the event and delivery together before attempting to enqueue. A reconciliation pass runs every eight seconds while the service is awake and queues eligible work from PostgreSQL. Jobs are identified by delivery ID and run. A conditional update claims replay and creates a new run. The signed receiver uniquely records the event ID in the order transaction and returns the existing order on duplicate delivery.

The worker makes up to five sends per ordinary run. It handles network errors, timeouts, HTTP 429 and server errors with exponential jitter. A valid 429 Retry-After takes precedence up to 30 seconds. Redirects and other statuses are terminal. The first lost-ack demo run uses one attempt to make manual replay visible. Each visitor starts with 30 event slots and regains one slot every two seconds up to capacity. Burst uses five slots together. Replay Original uses the existing event and can run at most four times per delivery. Each feed and replay is scoped to its visitor session.

## Checks

```sh
npm run verify
npx playwright install chromium
npm run verify:integration
```

`verify` runs formatting, type-aware lint, type checking and unit tests. With Docker Compose running, `verify:integration` starts a uniquely named disposable Postgres and Redis stack with dynamic loopback ports, applies migrations, runs integration tests, builds the production app and tests it in Playwright. It also picks an available web port and removes its Compose stack and volumes on exit. GitHub Actions uses both commands.

To use an installed browser, set `PLAYWRIGHT_CHANNEL=chrome` or `msedge` instead of installing Chromium. On PowerShell, use `$env:PLAYWRIGHT_CHANNEL = "msedge"` before running the integration check. `npm test` and `npm run test:e2e` remain available for focused runs.

For a separate visual pass, start with the [UI/UX handoff](docs/UI-UX.md).

## Host it

Use one Node service with PostgreSQL 16 and BullMQ-compatible Redis 7, and set the variables in `.env.example`. Set `APP_ORIGIN` to the service URL and use a strong private signing secret. Apply migrations with `npm run db:migrate` before starting the version. Build with `npm run build` and start with `npm start`; Next listens on the host's `PORT`. The process starts its worker through Node instrumentation. If the service sleeps, reconciliation and attempts resume on wake. Hosted behavior and idle Redis usage remain to be measured.

Read the [specification](SPEC.md) and [AI-assisted development notes](AI-DEVELOPMENT.md).
