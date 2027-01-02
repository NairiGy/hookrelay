# HookRelay UI/UX handoff

[Live demo](https://hookrelay-replay-at7j.onrender.com/) · [Local dashboard](http://127.0.0.1:3100) · [GitHub Issues](https://github.com/NairiGy/hookrelay/issues)

## Where to start

- [Dashboard and client interaction](../src/app/page.tsx) contains the feed, selected delivery and inspector, actions, receiver tally, and SSE refresh.
- [Architecture flow](../src/app/architecture-flow.tsx) renders the SVG and animates packets. [Flow paths](../src/app/flow-paths.ts) maps scoped run and attempt evidence to connected edges.
- [App shell](../src/app/layout.tsx) sets the page metadata. [Global styles](../src/app/globals.css) contain the dashboard layout and responsive styles.
- [Browser tests](../test/relay.e2e.spec.ts) exercise replay, reconnect and authentication. [Specification](../SPEC.md) defines the product and API contract.
- [Local preview and browser verification](#local-preview-and-browser-verification) provides the commands for checking dashboard changes.

## Local preview and browser verification

Use Node 22.22.0 and Docker Compose. Copy `.env.example` to `.env` for a fresh setup, then run the following commands.

```sh
npm ci
docker compose -p hookrelay up -d --wait
npm run db:migrate
npm run dev
```

Run `npm run verify` for formatting, lint, type checks, and unit tests. Install Chromium with `npx playwright install chromium`, then run `npm run verify:integration` for the disposable database, queue, and browser suite. To use an installed browser, set `PLAYWRIGHT_CHANNEL=chrome` or `msedge`. In PowerShell, use `$env:PLAYWRIGHT_CHANNEL = "msedge"` before the integration command.

## Preserve the behavior

In a fresh session, **Lost Response** records one receiver order even though the sender times out after five seconds. The inspector selects the failed run automatically. Choose **Retry Same Event** above the diagram to inspect the new run for the same event. Guidance shows the first eight characters of the order ID. Select either run to inspect its attempt and full order ID. **Send as New Event** creates a fresh event and order.

Use **Timeout + Retry** for automatic recovery. **Successful Delivery**, **Duplicate Delivery** and **Invalid Signature** demonstrate the other individual outcomes. Burst mixes three healthy sends with one duplicate and one timeout followed by a retry. Delivery Runs updates live, and the Redis Store card counts this visitor’s waiting and scheduled BullMQ jobs. The dashboard shows up to 30 event slots and restores one every two seconds. At zero slots, it shows a cooldown and automatically re-enables event creation when a slot refills. Burst re-enables at five slots.

Keep the existing client boundaries: submit through `POST /api/events` with an idempotency key, load `GET /api/deliveries`, show actual readiness from `GET /api/health`, and refresh the scoped snapshot on `GET /api/stream` invalidations and reconnect, and when the page becomes visible. Replay through `POST /api/deliveries/:id/replay` for a failed delivery. Use the actual attempt history, timeout with no HTTP status, and receiver order count.

Check desktop and narrow mobile widths. Keep controls keyboard-operable with visible focus, selected delivery and result feedback clear, and status text readable independently of color. Include the empty/loading, waking or disconnected, queued/sending, retry scheduled, failed, and delivered states in visual review.

## Follow-ups

Record confirmed drift here and link the corresponding `ui-ux` or `documentation` issue. See [agent instructions](../AGENTS.md#repository-conventions) for the issue contents and when follow-up can ship separately.

| Status           | Affected file or view   | Current truth and expected update                                                                                                                               | Issue and acceptance evidence                                                                                                                                    |
| ---------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resolved locally | Dashboard and inspector | Single scenarios and manual retries select the new run. Burst clears selection and shows progress for its five events. Session totals include older deliveries. | [Guided browser check](../test/relay.e2e.spec.ts#L33), [Burst check](../test/relay.e2e.spec.ts#L137) and [totals check](../test/relay.integration.test.ts#L121). |

## New-chat kickoff

> Review HookRelay’s dashboard using this handoff. Run the live failed-delivery and replay flow before proposing visual changes. Improve hierarchy, mobile layout and accessible state feedback while preserving the API contract and the two-attempt, one-order result. Verify the result with the browser flow.
