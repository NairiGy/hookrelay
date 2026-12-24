import { createHmac, timingSafeEqual } from "node:crypto";

export const ATTEMPT_TIMEOUT = 5000;
export const RETRY_AFTER_LIMIT = 30000;

function digest(secret: string, id: string, timestamp: string, body: string) {
  return createHmac("sha256", secret)
    .update(id + "." + timestamp + "." + body)
    .digest();
}

export function sign(
  secret: string,
  id: string,
  timestamp: number,
  body: string,
): Headers {
  const time = String(timestamp);
  return new Headers({
    "content-type": "application/json",
    "x-webhook-id": id,
    "x-webhook-timestamp": time,
    "x-webhook-signature":
      "t=" + time + ",v1=" + digest(secret, id, time, body).toString("hex"),
  });
}

export function verify(
  secret: string,
  headers: Headers,
  body: string,
  now: number,
): string | null {
  const id = headers.get("x-webhook-id");
  const time = headers.get("x-webhook-timestamp");
  const signature = /^t=(\d{1,12}),v1=([a-f0-9]{64})$/u.exec(
    headers.get("x-webhook-signature") ?? "",
  );
  if (
    !id ||
    !time ||
    !signature ||
    signature[1] !== time ||
    Math.abs(now - Number(time)) > 300
  )
    return null;
  const received = Buffer.from(signature[2] ?? "", "hex");
  const expected = digest(secret, id, time, body);
  return received.length === expected.length &&
    timingSafeEqual(received, expected)
    ? id
    : null;
}

export function retryDecision(
  status: number | null,
  retryAfter: string | null,
  attempt: number,
  budget: number,
  now = Date.now(),
  random = Math.random(),
): number | null {
  if (
    attempt >= budget ||
    (status !== null && status !== 429 && (status < 500 || status > 599))
  )
    return null;
  if (status === 429 && retryAfter !== null) {
    if (/^\d+$/u.test(retryAfter)) {
      return Math.min(Number(retryAfter) * 1000, RETRY_AFTER_LIMIT);
    }
    const delay = Date.parse(retryAfter) - now;
    if (Number.isFinite(delay))
      return Math.min(Math.max(0, delay), RETRY_AFTER_LIMIT);
  }
  return 500 * 2 ** (attempt - 1) + Math.floor(random * 350);
}
