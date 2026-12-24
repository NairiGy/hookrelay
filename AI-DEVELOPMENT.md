# AI-assisted development

The project owner approved the specification and delegated implementation. The brief required evidence of the hardest case: the receiver commits an order, the sender times out, and manual replay of the same event returns the original order.

We chose to use PostgreSQL delivery state as the durable record of pending enqueues. A BullMQ job carries only a delivery ID and run number. One deterministic job ID per run allows reconciliation to enqueue the same work safely after the initial enqueue fails. A row lock protects the worker's attempt claim, and the receiver's unique event ID makes repeated requests safe even when the sender cannot tell whether the first request completed.

Independent review found three concrete issues in the first implementation. Fetch treated a redirect as a network error, so the sender now inspects the actual 3xx and stops. A lease calculated before waiting on a lock could expire too early, so it now starts when the claim is persisted. Replaying a delivery could erase its terminal reason, so the delivery retains previous run failures and the inspector shows them alongside the attempts.

The integration checks use real PostgreSQL and Redis and assert a durable timeout and one receiver order, followed by two distinct attempt IDs and the same order ID after replay. Another check verifies one send for a redirect and two retries after 429. The Playwright check exercises the user-facing simulation and manual replay.
