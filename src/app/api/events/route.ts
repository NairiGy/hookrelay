import { readBounded, submission } from "../../../server/event";
import { failure, json, session } from "../../../server/http";
import { service } from "../../../server/service";
import { accept, Conflict, Limit } from "../../../server/store";

export async function POST(request: Request) {
  const key = request.headers.get("idempotency-key");
  if (!key || !/^[\w.-]{1,100}$/u.test(key))
    return failure("Provide a valid Idempotency-Key", 400);
  let input: unknown;
  try {
    input = JSON.parse(await readBounded(request)) as unknown;
  } catch {
    return failure("Expected a JSON event of at most 8 KB", 400);
  }
  const parsed = submission.safeParse(input);
  if (!parsed.success)
    return failure(
      "Expected an order.created event with a synthetic SKU and quantity",
      400,
    );
  const owner = await session();
  if (!owner) return failure("Session unavailable", 503);
  const { scenario, ...event } = parsed.data;
  const engine = service();
  try {
    const delivery = await accept(engine.db, owner, key, event, scenario);
    if (delivery.status === "queued") {
      try {
        await engine.enqueue({
          id: delivery.id,
          run: delivery.run,
          sessionId: owner,
        });
      } catch {
        /* The durable queued delivery is recovered by reconciliation. */
      }
    }
    engine.notify(owner);
    return json({ eventId: delivery.eventId, deliveryId: delivery.id }, 202);
  } catch (error) {
    if (error instanceof Conflict) return failure(error.message, 409);
    if (error instanceof Limit) return failure(error.message, 429);
    throw error;
  }
}
