import { z } from "zod";
import { failure, json, session } from "../../../../../server/http";
import { service } from "../../../../../server/service";
import { replay } from "../../../../../server/store";

export async function POST(
  _: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return failure("Invalid delivery ID", 400);
  const owner = await session(false);
  if (!owner) return failure("No demo session", 404);
  const engine = service();
  const updated = await replay(engine.db, owner, id.data);
  if (!updated) return failure("Delivery is unavailable for replay", 409);
  try {
    await engine.enqueue({
      id: updated.id,
      run: updated.run,
      sessionId: owner,
    });
  } catch {
    /* Reconciliation uses the new durable run number. */
  }
  engine.notify(owner);
  return json({ deliveryId: updated.id, run: updated.run }, 202);
}
