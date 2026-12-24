import { json, session } from "../../../server/http";
import { service } from "../../../server/service";
import { snapshot } from "../../../server/store";

export async function GET() {
  const owner = await session();
  if (!owner) return json({ deliveries: [], orders: [] });
  return json(await snapshot(service().db, owner));
}
