# HookRelay MVP

## Goal

Give a developer a way to inspect a failed webhook, replay it, and verify in the built-in receiver that retrying did not create a duplicate order. The public demo should make that story understandable in about a minute.

## Demo and scope

1. Select **Lost Response**. HookRelay sends a signed order event to its built-in receiver. The receiver commits the demo order, then delays its first response past the five-second sender timeout.
2. The dashboard shows an expired attempt and a failed delivery. The inspector selects the failed run and shows its attempt history.
3. Select **Retry Same Event**. The inspector automatically selects the new run. The receiver recognizes the same event and shows **two attempts, one order** across the two runs. The loss is deterministic. This scenario uses a one-attempt automatic budget so the manual replay is visible. Ordinary deliveries use the five-attempt policy below.

The dashboard also offers Successful Delivery, Duplicate Delivery, Timeout + Retry, Invalid Signature, and Burst (5×). Burst reserves five event slots together for three successful deliveries, one duplicate delivery and one timeout with automatic retry. It schedules their first sends at offsets of 0, 140, 310, 460, and 690 milliseconds and holds the initial receiver acknowledgments briefly so the four worker slots leave real waiting work in Redis. Send as New Event sends the selected payload as a fresh event. Burst replaces the previous selection with progress and totals for the five submitted events. Selecting any run restores individual inspection. The live architecture highlights observed run evidence and paces packet motion for readability.

Use one synthetic order event type, one built-in receiver, and one embedded Node worker. The dashboard includes an engine health indicator, delivery feed, attempt inspector, receiver order count, and per-delivery replay. The first release stops there. Multi-endpoint routing, arbitrary URLs, random chaos modes, a circuit breaker, and bulk replay are later candidates.

## Architecture and data

- **Next.js App Router, React, TypeScript, Tailwind CSS.** Route handlers accept events, return delivery history, start a replay, serve health and SSE, and implement the sink. Start the BullMQ worker from Node-only `src/instrumentation.ts`. Keep its startup state on `globalThis` to prevent duplicate workers within one development process. Shut down the worker and its clients cleanly.
- **PostgreSQL 16, Drizzle ORM and Drizzle Kit.** Postgres holds the durable state. Start with `events`, `deliveries`, `delivery_attempts`, and `demo_orders`. Unique constraints protect the caller idempotency key, one delivery per event for the built-in sink, and one order per event. Attempt rows store attempt ID and run, start and finish times, outcome, and sanitized headers and response details. A timeout has a nullable HTTP status and an explicit timeout outcome.
- **Redis 7, BullMQ 5 and ioredis.** Persist the event and its queued delivery in one Postgres transaction before enqueueing. Use the queued delivery as a durable enqueue record. Recover pending enqueues on startup and through a bounded reconciliation pass. Use a deterministic BullMQ job ID per delivery run. Reconciliation reuses that ID. A successful manual replay claim advances the run number, giving it a fresh job ID while preserving the original event, delivery and attempt history.
- **EventSource and Redis Pub/Sub.** The delivery API provides the current state from Postgres. Publish invalidations after durable state changes. Fetch a fresh snapshot on initial load, on SSE reconnect and when the page becomes visible again. Dispose of subscriptions when clients disconnect.

## Delivery contract

- `POST /api/events` takes a supported event and an `Idempotency-Key`. Identical repeats return the existing event and delivery IDs. Reusing the key with a different payload returns a conflict. Return `202` for accepted work once the queued record is durable.
- `GET /api/deliveries` returns scoped deliveries and attempt details. `POST /api/deliveries/:id/replay` accepts a terminal failed delivery. A conditional database update allows a single new run when replay is clicked concurrently. `GET /api/stream` streams updates. `GET /api/health` reports actual queue/worker readiness. `POST /api/sink` implements the signed receiver.
- Send the stable event ID as `X-Webhook-Id`, a fresh timestamp as `X-Webhook-Timestamp`, and `t=<timestamp>,v1=<hex>` as `X-Webhook-Signature`. Sign `eventId.timestamp.rawBody` using HMAC-SHA256. Verify the raw request, require matching timestamps, and reject timestamps outside a five-minute window. Use a constant-time comparison for equal-length digests. Record the event ID and its order in the same transaction. An authenticated duplicate gets a successful acknowledgment and the existing order.
- Bound each HTTP attempt to **five seconds**, including reading the response body. Use the configured built-in sink destination. A `2xx` succeeds. Timeouts, transient network errors, `429`, and `5xx` can retry. Honor a valid `Retry-After` on `429`, with a documented upper bound. Other responses are terminal. Count at most **five actual sends per ordinary run**, including the initial attempt. Use exponential backoff with jitter between sends. Retain the terminal reason and original attempt records on replay.
- A hosted demo uses synthetic inputs and a per-session bucket of 30 event slots, refilling one slot every two seconds. An insufficient balance returns HTTP 429 with Retry-After. Identical retries and Retry Same Event use the existing event. Scope the feed and actions to the visitor’s demo session. Keep secrets server-side. The deploy target is one Node service with external Postgres and Redis. Render is a candidate. Its free service can sleep, so queued work may resume only when the instance wakes. Measure idle Redis use before promising a free-tier budget.

## Acceptance cases

| Case                                          | Expected result                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Healthy send                                  | One accepted event, one successful delivery, one receiver order.                                                               |
| Lost acknowledgment and manual replay         | One timeout, one successful replay, one durable order. Event ID stays stable and attempt IDs differ.                           |
| Concurrent event submissions or Replay clicks | Idempotent submission shares the existing result. Only one replay run is scheduled.                                            |
| Postgres commit followed by enqueue failure   | Reconciliation schedules the durable delivery. Rerunning reconciliation does not create another job for the same run.          |
| Invalid signature or stale timestamp          | Sink rejects the request before creating an order.                                                                             |
| Retryable versus terminal response            | Retry policy follows the documented cap and `Retry-After`. A terminal response or exhausted budget is visible with its reason. |
| SSE disconnect and reconnect                  | The snapshot catches up to state changes that happened while disconnected.                                                     |

## Short build plan

| When                  | Deliverable                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Before implementation | Verify the local runtime and package set. Bring up disposable Postgres and Redis and prove connections. Record the first acceptance cases before writing feature code.         |
| Day 1                 | Scaffold Next.js, strict TypeScript, lint, formatting, and CI. Add Compose, `.env.example`, Drizzle migrations, and the synthetic sink.                                        |
| Days 2–3              | Implement durable enqueue, signed delivery, retry classification, attempt history, and manual replay. Prove commit-before-timeout and enqueue recovery with integration tests. |
| Days 4–5              | Add the delivery feed, inspector, and Playwright acceptance test. Verify a fresh setup, record the demo, and document the independent review finding and test evidence.        |
| Week 2 if needed      | Run a hosted smoke test, measure idle commands and cold-start behavior, and polish the demo.                                                                                   |

## Tool readiness before handoff

Node `22.22.0`, npm, Git, and authenticated GitHub CLI were verified. A scratch install resolved the proposed packages, the framework and development CLIs started under the pinned Node version, and Playwright opened Chrome successfully. The checked package lines include Next.js 16, React 19, Tailwind 4, TypeScript 5, BullMQ 5, ESLint 10 with typescript-eslint 8, and Vitest 4.

Docker Desktop and Compose were verified with a disposable stack. Node `22.22.0` ran `SELECT 1` against PostgreSQL `16.16`, received `PONG` from Redis `7.4.12`, and completed a BullMQ job through a real worker. Use these service major versions locally and in CI. Hosted deployment is a later check and needs a verified Node host, Postgres credentials, and a BullMQ-compatible Redis TCP/TLS connection.

Official references. [Next.js instrumentation](https://nextjs.org/docs/pages/api-reference/file-conventions/instrumentation) · [BullMQ connections](https://docs.bullmq.io/guide/connections) · [BullMQ worker options](https://api.docs.bullmq.io/interfaces/v5/WorkerOptions.html) · [Drizzle migrations](https://orm.drizzle.team/docs/migrations) · [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) · [Render free services](https://render.com/docs/free) · [Upstash BullMQ usage](https://upstash.com/docs/redis/integrations/bullmq)
