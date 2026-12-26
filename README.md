# HookRelay

[Open the live demo](https://hookrelay-replay-at7j.onrender.com/)

HookRelay is a webhook delivery demo for inspecting signed requests, retries, and replays. It demonstrates how a receiver can save an order even when the sender times out.

## Try the demo

1. Select **Lost Ack** and wait for the delivery to fail after five seconds.
2. Select the failed run in **Delivery Runs**, then choose **Replay Original**.
3. Select the replayed run. The Inspector shows a successful acknowledgment and the same order ID. The two runs contain two attempts and one saved order.

**Burst (5×)** schedules three Happy Path events, one Duplicate Event, and one Timeout + Retry. Select a delivery to see its route and outcome in the live architecture diagram.

## Architecture

```mermaid
flowchart LR
    Browser["Browser dashboard"]

    subgraph RenderApp["Render · one Next.js service"]
        API["API routes<br/>Submit, inspect, replay, health"]
        Worker["Embedded BullMQ worker<br/>Sign, send, retry"]
        Sink["Built-in webhook receiver<br/>Verify and deduplicate"]
        SSE["SSE endpoint<br/>Signal delivery changes"]
    end

    PG[("PostgreSQL<br/>Events, deliveries, attempts, orders")]
    Redis[("Redis-compatible store<br/>BullMQ jobs and Pub/Sub")]

    Browser -->|"Submit, replay, fetch snapshot"| API
    API -->|"Save delivery before enqueueing"| PG
    API -->|"Enqueue a delivery run"| Redis
    API -->|"Read session queue depth"| Redis
    Redis -->|"Dispatch job"| Worker
    Worker <-->|"Recover pending deliveries and record attempts"| PG
    Worker -->|"Signed HTTP request"| Sink
    Sink <-->|"Write or reuse the order by event ID"| PG
    Sink -->|"Publish receiver updates"| Redis
    Worker -->|"Publish status changes"| Redis
    Redis -->|"Notify"| SSE
    SSE -->|"Signal the browser to fetch a fresh snapshot"| Browser
```

## How it works

- PostgreSQL stores the event and delivery before BullMQ enqueueing. A reconciliation pass recovers deliveries that were committed before an enqueue failed.
- The worker signs requests with HMAC-SHA256 and retries transient failures. The receiver verifies the signature and uses `UNIQUE(event_id)` to save one order per event.
- **Replay Original** keeps the event ID and starts a new delivery run. **Replay as New Event** creates a fresh event and order.
- Each demo session has 30 event slots. One slot refills every two seconds, and Burst reserves five together.

Built with TypeScript, Next.js, React, Tailwind CSS, PostgreSQL, Drizzle, BullMQ, Redis Pub/Sub, and Server-Sent Events. Hosted on Render.

[Project specification](SPEC.md)
