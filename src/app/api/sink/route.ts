import { setTimeout } from "node:timers/promises";
import { z } from "zod";
import { readBounded } from "../../../server/event";
import { failure, json } from "../../../server/http";
import { verify } from "../../../server/policy";
import { service } from "../../../server/service";
import { receive } from "../../../server/store";

export async function POST(request: Request) {
  let raw: string;
  try {
    raw = await readBounded(request);
  } catch {
    return failure("Invalid request body", 400);
  }
  const engine = service();
  const id = z
    .uuid()
    .safeParse(
      verify(
        engine.config.WEBHOOK_SECRET,
        request.headers,
        raw,
        Math.floor(Date.now() / 1000),
      ),
    );
  if (!id.success) return failure("Invalid webhook authentication", 401);
  const receiver = await receive(engine.db, id.data, raw);
  if (!receiver) return failure("Unknown webhook event", 404);
  if (!receiver.duplicate) engine.notify(receiver.sessionId);
  if (receiver.delay) await setTimeout(6200);
  return json({ orderId: receiver.order.id, duplicate: receiver.duplicate });
}
