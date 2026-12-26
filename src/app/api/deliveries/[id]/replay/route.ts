import { z } from "zod";
import {
  failure,
  json,
  rateLimited,
  session,
} from "../../../../../server/http";
import { jobId, service } from "../../../../../server/service";
import {
  Conflict,
  Limit,
  replay,
  replayNew,
} from "../../../../../server/store";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return failure("Invalid delivery ID", 400);
  const owner = await session(false);
  if (!owner) return failure("No demo session", 404);
  const engine = service();
  const mode = new URL(request.url).searchParams.get("mode") ?? "original";
  if (mode !== "original" && mode !== "new")
    return failure("Invalid replay mode", 400);
  const key = request.headers.get("idempotency-key");
  if (mode === "new" && (!key || !/^[\w.-]{1,100}$/u.test(key)))
    return failure("Provide a valid Idempotency-Key", 400);
  let updated;
  try {
    updated =
      mode === "new"
        ? await replayNew(engine.db, owner, id.data, key ?? "")
        : await replay(engine.db, owner, id.data);
  } catch (error) {
    if (error instanceof Conflict) return failure(error.message, 409);
    if (error instanceof Limit) return rateLimited(error);
    throw error;
  }
  if (!updated) return failure("Delivery is unavailable for replay", 409);
  try {
    if (updated.status === "queued") await engine.enqueue(updated);
  } catch {
    /* Reconciliation uses the new durable run number. */
  }
  const runId = jobId(updated.id, updated.run);
  engine.notify(owner, runId);
  const delivery = {
    eventId: updated.eventId,
    deliveryId: updated.id,
    runId,
    run: updated.run,
  };
  return json({ ...delivery, deliveries: [delivery] }, 202);
}
