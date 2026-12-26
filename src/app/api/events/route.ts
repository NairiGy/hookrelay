import { readBounded, submission } from "../../../server/event";
import { failure, json, rateLimited, session } from "../../../server/http";
import { jobId, service } from "../../../server/service";
import { accept, acceptBurst, Conflict, Limit } from "../../../server/store";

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
    const admitted =
      scenario === "burst"
        ? await acceptBurst(engine.db, owner, key, event)
        : [await accept(engine.db, owner, key, event, scenario)];
    const queued = admitted.filter(({ status }) => status === "queued");
    try {
      if (scenario === "burst" && queued.length)
        await engine.enqueueBurst(queued);
      else if (queued[0]) await engine.enqueue(queued[0]);
    } catch {
      /* The durable queued records are recovered by reconciliation. */
    }
    const deliveries = admitted.map(({ id, eventId, run }) => {
      const runId = jobId(id, run);
      engine.notify(owner, runId);
      return { eventId, deliveryId: id, runId };
    });
    return json({ ...deliveries[0], deliveries }, 202);
  } catch (error) {
    if (error instanceof Conflict) return failure(error.message, 409);
    if (error instanceof Limit) return rateLimited(error);
    throw error;
  }
}
