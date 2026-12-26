# HookRelay UI/UX handoff

[Live demo](https://hookrelay-replay-at7j.onrender.com/) · [Local dashboard](http://127.0.0.1:3100) · [GitHub Issues](https://github.com/NairiGy/hookrelay/issues)

## Where to start

- [Dashboard and client interaction](../src/app/page.tsx) contains the feed, selected delivery and inspector, actions, receiver tally, and SSE refresh.
- [Architecture flow](../src/app/architecture-flow.tsx) renders the SVG and animates packets. [Flow paths](../src/app/flow-paths.ts) maps scoped run and attempt evidence to connected edges.
- [App shell](../src/app/layout.tsx) sets the page metadata. [Global styles](../src/app/globals.css) contain the dashboard layout and responsive styles.
- [Browser tests](../test/relay.e2e.spec.ts) exercise replay, reconnect and authentication. [Specification](../SPEC.md) defines the product and API contract.
- [Local setup](../README.md#run-locally) starts the dashboard with `npm run dev`. Run `npm run verify` for the fast check and `npm run verify:integration` for the build-backed browser flow. See [browser setup](../README.md#checks) for Chromium and installed-browser options.

## Preserve the behavior

In a fresh session, **Lost Ack** records one receiver order even though the sender times out after five seconds. Select the failed run and choose **Replay Original** to start a second run for the same event. Select either run to inspect its attempt and receiver order. **Replay as New Event** creates a fresh event and order.

The other controls exercise a healthy send, a confirmed duplicate, a timeout and automatic retry, a rejected signature, and a five-event burst. Burst mixes three healthy sends with one duplicate and one timeout followed by a retry. Delivery Runs updates live, and the Redis Store card counts this visitor’s waiting and scheduled BullMQ jobs. The dashboard shows up to 30 event slots and restores one every two seconds. At zero slots, it shows a cooldown and automatically re-enables event creation when a slot refills. Burst re-enables at five slots.

Keep the existing client boundaries: submit through `POST /api/events` with an idempotency key, load `GET /api/deliveries`, show actual readiness from `GET /api/health`, and refresh the scoped snapshot on `GET /api/stream` invalidations and reconnect. Replay through `POST /api/deliveries/:id/replay` for a failed delivery. Use the actual attempt history, timeout with no HTTP status, and receiver order count.

Check desktop and narrow mobile widths. Keep controls keyboard-operable with visible focus, selected delivery and result feedback clear, and status text readable independently of color. Include the empty/loading, waking or disconnected, queued/sending, retry scheduled, failed, and delivered states in visual review.

## Follow-ups

Record confirmed drift here and link the corresponding `ui-ux` or `documentation` issue. See [agent instructions](../AGENTS.md#repository-conventions) for the issue contents and when follow-up can ship separately.

| Status | Affected file or view | Current truth and expected update | Issue and acceptance evidence |
| ------ | --------------------- | --------------------------------- | ----------------------------- |

## New-chat kickoff

> Review HookRelay’s dashboard using this handoff. Run the live failed-delivery and replay flow before proposing visual changes. Improve hierarchy, mobile layout and accessible state feedback while preserving the API contract and the two-attempt, one-order result. Verify the result with the browser flow.
