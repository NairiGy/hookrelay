# HookRelay architecture

[Dashboard demo](https://hookrelay-replay-at7j.onrender.com/) · [Project overview](../README.md)

A timeout leaves the sender with an unanswered question. Did the receiver commit the order? HookRelay keeps the sender’s attempt result and the receiver’s receipt separately. In **Lost Response**, both “timed out” and “order created” are true.

## What stays the same on replay?

| Identifier     | Purpose                                               | Retry Same Event                 |
| -------------- | ----------------------------------------------------- | -------------------------------- |
| Submission key | Makes repeated API submissions safe within a session  | No new submission                |
| Event ID       | Identifies the business event at the receiver         | Same                             |
| Delivery ID    | Tracks this event’s delivery to the built-in receiver | Same                             |
| Run number     | Groups attempts under one retry budget                | Increments                       |
| Attempt ID     | Identifies one worker claim                           | New                              |
| Order ID       | Identifies the saved business result                  | Same if the order already exists |

**Send as New Event** creates a fresh event ID. The same payload can then produce another order. Comparing payloads alone would incorrectly merge two legitimate purchases of the same item.

## Failure recovery matrix

| Failure or ambiguity                        | Response                                                                                                                                                         | Boundary or evidence                                                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Client repeats a submission                 | Return the existing event and delivery for the same key and input. Reject conflicting reuse with HTTP 409.                                                       | [Session-scoped admission](../src/server/store.ts#L83)                                                                                 |
| PostgreSQL commits but enqueue fails        | The queued row survives. Reconciliation checks due work on readiness and every eight seconds, up to 30 rows per pass.                                            | [Recovery loop](../src/server/service.ts#L211) · [Enqueue recovery test](../test/relay.integration.test.ts#L198)                       |
| Worker stops after claiming work            | A subsequent claim after the 15-second lease expires marks the old attempt interrupted. It consumes budget even if the request never left the process.           | [Claim and lease](../src/server/store.ts#L389)                                                                                         |
| Receiver commits but the reply arrives late | The first Lost Response run stops after one timeout. Replay sends the same event. The receiver returns the existing order.                                       | [Order transaction](../src/server/store.ts#L329) · [Two-click browser test](../test/relay.e2e.spec.ts#L33)                             |
| Two callers replay a failure                | A conditional update advances a failed delivery to queued once. The previous failure remains inspectable.                                                        | [Replay claim](../src/server/store.ts#L210) · [Concurrent replay test](../test/relay.integration.test.ts#L198)                         |
| Network error, timeout, HTTP 429 or 5xx     | Retry within the run budget. Use exponential backoff with jitter or a valid 429 Retry-After capped at 30 seconds.                                                | [Retry policy](../src/server/policy.ts) · [429 test](../test/relay.integration.test.ts#L299)                                           |
| Invalid signature or redirect               | The receiver rejects invalid signatures with 401 before writing. The sender records redirects without following them. Both stop the run.                         | [Receiver](../src/app/api/sink/route.ts) · [Redirect test](../test/relay.integration.test.ts#L273)                                     |
| Live update is missed                       | The dashboard fetches a fresh snapshot on connection, reconnect and return to the tab. A missed notification can leave the display stale until the next refresh. | [Stream client](../src/app/page.tsx) · [Reconnect test](../test/relay.e2e.spec.ts#L89) · [Tab refresh](../test/relay.e2e.spec.ts#L178) |

## Delivery guarantees and limits

- HTTP 202 confirms that PostgreSQL accepted the work. A sender timeout can coexist with a committed order. Recovery depends on the database, queue and worker becoming available again.
- A normal run allows up to five attempts, each with a five-second timeout covering the response body. The initial Lost Response run has a one-attempt budget so the visitor can replay it. Failed deliveries can advance through run five. See [worker](../src/server/service.ts#L145) and [budget test](../test/relay.integration.test.ts#L331).
- Requests can arrive more than once. The built-in receiver enforces **at most one order per event ID** with a [unique database constraint](../src/server/schema.ts#L98). Delivery can still fail permanently. An external receiver would need its own atomic deduplication for business effects such as charging a card.
- The feed contains the latest 20 deliveries and their runs. Session totals include older records. Attempts count persisted claims. Duplicates prevented counts attempts with an explicit duplicate receipt. A timeout alone proves neither success nor duplication. See [snapshot query](../src/server/store.ts#L254) and [session isolation test](../test/relay.integration.test.ts#L121).

## Design trade-offs

**PostgreSQL owns delivery state.** The API saves an event and its queued delivery in one transaction. The delivery row also serves as the pending enqueue record. This avoids a separate outbox table for a single destination, at the cost of periodic polling and a delay after enqueue failure. A separate outbox could support independent publishing to multiple destinations.

**BullMQ schedules work.** A [job](../src/server/service.ts#L59) carries the delivery ID, run number and session ID. Its deterministic ID limits duplicate queue entries while a job exists. Completed jobs are removed, so a database row lock and run checks still guard claims. The receiver’s unique key protects the order even when a request crosses the network twice.

**One service runs the API, dashboard and worker.** The [Node startup hook](../src/instrumentation.ts) keeps deployment small. They share resources and restart together. Separate workers would allow independent scaling and failure isolation.

**Redis Pub/Sub signals changes.** SSE prompts a database refresh. This keeps the browser independent of a replayable event log, at the cost of an extra read per refresh. The animation illustrates recorded stages. Its timing does not measure network latency.
