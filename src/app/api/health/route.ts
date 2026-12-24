import { json } from "../../../server/http";
import { service } from "../../../server/service";
export async function GET() {
  try {
    const ready = await service().healthy();
    return json({ ready }, ready ? 200 : 503);
  } catch {
    return json({ ready: false }, 503);
  }
}
