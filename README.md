# HookRelay

HookRelay shows how a webhook can time out even after its receiver has saved an order. Replay the failed delivery and inspect the two attempts against the single order saved in PostgreSQL.

## Run locally

Use Node 22.22.0, npm and Docker Compose. Copy `.env.example` to `.env`, then run:

```sh
npm ci
docker compose -p hookrelay up -d --wait
npm run db:migrate
npm run dev
```

Open [localhost:3100](http://127.0.0.1:3100). Choose **Simulate lost acknowledgment**. After the five-second timeout, choose **Replay**. The first attempt has no HTTP status, the second is acknowledged, and the same receiver order remains visible. **Send healthy event** shows the ordinary delivery path.

## How it works

The HTTP API commits the event and delivery together before attempting to enqueue. A reconciliation pass runs every eight seconds while the service is awake and queues eligible work from PostgreSQL. Jobs are identified by delivery ID and run. A conditional update claims replay and creates a new run. The signed receiver uniquely records the event ID in the order transaction and returns the existing order on duplicate delivery.

The worker makes up to five sends per ordinary run. It handles network errors, timeouts, HTTP 429 and server errors with exponential jitter. A valid 429 Retry-After takes precedence up to 30 seconds. Redirects and other statuses are terminal. The first lost-ack demo run uses one attempt to make manual replay visible. Each visitor can create eight events, send up to 30 times, and replay a delivery at most four times. Each feed and replay is scoped to its visitor session.

## Checks

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

For the integration cases set `RUN_INTEGRATION=1`, `TEST_DATABASE_URL=postgres://hookrelay:hookrelay@127.0.0.1:55442/hookrelay` and `TEST_REDIS_URL=redis://127.0.0.1:56382` in your shell after migration. Run the suite against a disposable stack before starting the web application. The hosted demo uses its own database and queue namespace.

## Host it

Use one Node service with PostgreSQL 16 and BullMQ-compatible Redis 7, and set the variables in `.env.example`. Set `APP_ORIGIN` to the service URL and use a strong private signing secret. Apply migrations with `npm run db:migrate` before starting the version. Build with `npm run build` and start with `npm start`; Next listens on the host's `PORT`. The process starts its worker through Node instrumentation. If the service sleeps, reconciliation and attempts resume on wake. Hosted behavior and idle Redis usage remain to be measured.

Read the [specification](SPEC.md) and [AI-assisted development notes](AI-DEVELOPMENT.md).
