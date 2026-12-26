# HookRelay | Webhook Delivery Engine

[**Open the live demo**](https://hookrelay-replay-at7j.onrender.com/)

HookRelay delivers webhooks, processes background jobs, and lets you inspect retries and replays in a live dashboard. The API, worker, and dashboard run in a single Next.js service.

## System Architecture

![HookRelay architecture diagram showing a timeout, retry, and reuse of the saved order](docs/architecture.png)

### Key Engineering Decisions

- **Durable ingestion.** `POST /api/events` saves the event and delivery in PostgreSQL before enqueueing in BullMQ. A reconciliation pass recovers persisted deliveries if enqueueing fails.
- **Database-enforced idempotency.** The receiver uses `UNIQUE(event_id)` to save one order per event and returns the existing order on repeat delivery.
- **HMAC-SHA256 verification.** The worker signs outbound requests with `X-Webhook-Signature`. The receiver returns `401` for invalid signatures before writing an order.
- **Live updates.** Redis Pub/Sub carries status updates to the SSE endpoint, which signals the browser to fetch a fresh delivery snapshot. The diagram animates the recorded stages.

## Interactive Demo Scenarios

Try a few scenarios, then select a run to see its path and delivery details.

- **Happy Path** sends a signed webhook and saves one order.
- **Duplicate Event** delivers the same event twice and reuses the saved order.
- **Timeout + Retry** lets the first attempt time out and schedules an automatic retry with backoff.
- **Invalid HMAC** returns `401` from the receiver so the worker can record the rejection.
- **Lost Ack** saves the order but delays the acknowledgment past the timeout so you can try **Replay Original**.
- **Burst (5×)** schedules three Happy Path events, one Duplicate Event, and one Timeout + Retry.

## Tech Stack

Next.js (App Router) · TypeScript · Tailwind CSS · BullMQ · PostgreSQL · Redis · Server-Sent Events
