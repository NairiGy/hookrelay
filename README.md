# HookRelay | Webhook Delivery Engine

[![CI](https://github.com/NairiGy/hookrelay/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/NairiGy/hookrelay/actions/workflows/check.yml)
[**Open the live demo**](https://hookrelay-replay-at7j.onrender.com/) · [Architecture and failure recovery](docs/architecture.md)

_The live demo may take a moment to wake up after inactivity._

**An order was saved, but the webhook sender timed out. Is it safe to retry?**

HookRelay demonstrates how to retry a webhook without creating a second order. The sender keeps the event ID across attempts. The built-in receiver uses that ID to recognize the event and return the original order.

In a fresh session, choose **Lost Response**, wait five seconds, then choose **Retry Same Event**. The same order ID appears twice. The session totals show two attempts and one order.

![Two attempts, one order. The sender times out, then replays the event and the receiver reuses the saved order.](docs/lost-ack.gif)

## System architecture

![Webhook delivery from the dashboard through the API and worker to the receiver, with PostgreSQL storage and Redis updates](docs/architecture.png)

### Key engineering decisions

- **Durable ingestion.** PostgreSQL stores the event and queued delivery together. A reconciliation pass recovers work if enqueueing in BullMQ fails.
- **Receiver idempotency.** A database constraint on `demo_orders.event_id` prevents concurrent requests from creating two orders for one event.
- **Signed requests.** The worker signs the event ID, timestamp and body with HMAC-SHA256. The receiver rejects invalid signatures before writing an order.
- **Live updates.** Redis Pub/Sub and Server-Sent Events tell the dashboard when to fetch a fresh database snapshot.

[Explore the recovery matrix, trade-offs and limits](docs/architecture.md) · [AI-assisted development](AI-DEVELOPMENT.md)

## More scenarios

**Timeout + Retry** lets the worker retry automatically. **Burst (5×)** tracks five events together. Select a run to inspect its attempts. **Send as New Event** assigns a fresh ID, so the same payload can create another order.

You can also try **Successful Delivery**, **Duplicate Delivery** and **Invalid Signature**.

## Tech stack

Next.js (App Router) · TypeScript · Tailwind CSS · BullMQ · PostgreSQL · Redis · Server-Sent Events
