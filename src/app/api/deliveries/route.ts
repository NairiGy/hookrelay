import { json, session } from "../../../server/http";
import { service } from "../../../server/service";
import { snapshot } from "../../../server/store";
import { EVENT_SLOT_CAPACITY } from "../../../event-slots";

export async function GET() {
  const owner = await session();
  if (!owner)
    return json({
      deliveries: [],
      orders: [],
      eventSlots: { slots: EVENT_SLOT_CAPACITY, nextRefillInMs: null },
    });
  const engine = service();
  const state = await snapshot(engine.db, owner);
  return json({
    ...state,
    queue: await engine.observeWaiting(state.deliveries),
  });
}
