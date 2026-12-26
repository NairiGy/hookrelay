import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import type { Limit } from "./store";
const cookieName = "hookrelay-demo";
export async function session(create = true) {
  const jar = await cookies();
  const prior = z.uuid().safeParse(jar.get(cookieName)?.value);
  if (prior.success) return prior.data;
  if (!create) return null;
  const id = randomUUID();
  jar.set(cookieName, id, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 86400,
    secure: process.env.APP_ORIGIN?.startsWith("https:") ?? false,
  });
  return id;
}
export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
export const failure = (error: string, status: number) =>
  json({ error }, status);

export function rateLimited(limit: Limit) {
  const response = json(
    { error: limit.message, eventSlots: limit.eventSlots },
    429,
  );
  response.headers.set("retry-after", String(limit.retryAfterSeconds));
  return response;
}
