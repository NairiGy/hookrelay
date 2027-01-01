# AI-assisted development

## Project owner

The owner approved the [specification](SPEC.md) and delegated implementation. For the dashboard revision, the owner requested a guided replay, kept session reset out of scope and required browser verification and regression checks at each milestone.

## AI implementation and review

Codex implemented the delivery service, dashboard and automated checks. The case below separates the engineering proposal from the acceptance criteria. The available project record does not attribute individual implementation choices to the owner.

**Brief.** Demonstrate what happens when the receiver saves an order before the sender times out. Replaying the event must preserve the order.

**Implementation.** The delivery row doubles as a durable record of pending work. Each BullMQ job carries a delivery ID, run number and session ID. The receiver inserts the order under a unique event ID. The sender records the timeout independently of the receiver’s receipt.

**Review changes.** Independent review found that replay could erase the original terminal reason. The revised implementation retains prior run failures, so reviewers can inspect both the timeout and the successful replay. Review also caught redirects being treated as network errors and leases starting before a lock wait. The sender now records the 3xx response, and the worker sets the lease when saving its claim.

## Verification

The [PostgreSQL and Redis integration test](test/relay.integration.test.ts#L198) checks recovery after an enqueue failure, two concurrent replay requests, the original timeout reason, distinct attempt IDs and one unchanged order ID. Separate cases cover [redirects](test/relay.integration.test.ts#L273) and [429 retries](test/relay.integration.test.ts#L299).

The [Playwright scenario](test/relay.e2e.spec.ts#L33) exercises the real dashboard at 1366×768. It verifies the sender timeout, receiver success, automatically selected replay and unchanged order ID. The [recording](docs/lost-ack.gif) shows that flow against a local production build.
