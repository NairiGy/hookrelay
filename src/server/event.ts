import { z } from "zod";
export const demoScenarios = [
  "normal",
  "lost-ack",
  "duplicate",
  "retry-timeout",
  "invalid-hmac",
  "burst",
] as const;
export type DemoScenario = (typeof demoScenarios)[number];
export const orderEvent = z.strictObject({
  type: z.literal("order.created"),
  order: z.strictObject({
    sku: z.string().regex(/^[A-Z0-9-]{1,32}$/u),
    quantity: z.number().int().min(1).max(10),
  }),
});
export const submission = orderEvent.extend({
  scenario: z.enum(demoScenarios).default("normal"),
});

export async function readBounded(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 8192) {
        await reader.cancel();
        throw new Error("Request body exceeds 8 KB");
      }
      chunks.push(value);
    }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Buffer.concat(chunks),
    );
  } finally {
    reader.releaseLock();
  }
}
