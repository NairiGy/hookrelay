import { json, session } from "../../../server/http";
import { service } from "../../../server/service";
import { snapshot } from "../../../server/store";

export async function GET() {
  const owner = await session();
  if (!owner) return json({ deliveries: [], orders: [] });
  const engine = service();
  const state = await snapshot(engine.db, owner);
  return json({
    ...state,
    queue: await engine.observeWaiting(state.deliveries),
  });
}
