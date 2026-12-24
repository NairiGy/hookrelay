import { describe, expect, it } from "vitest";
import { retryDecision, sign, verify } from "../src/server/policy";

describe("delivery contract", () => {
  const secret = "local-testing-secret";
  const now = 1760000000;
  it("authenticates exactly the original event, timestamp and raw body", () => {
    const headers = sign(secret, "event-1", now, '{"x":1}');
    expect(verify(secret, headers, '{"x":1}', now)).toBe("event-1");
    expect(verify(secret, headers, '{ "x":1}', now)).toBeNull();
    expect(verify(secret, headers, '{"x":1}', now + 301)).toBeNull();
    headers.set("x-webhook-timestamp", String(now + 1));
    expect(verify(secret, headers, '{"x":1}', now)).toBeNull();
  });
  it("caps retries, handles terminal outcomes and honors bounded Retry-After", () => {
    expect(retryDecision(429, "120", 1, 5, now * 1000, 0)).toBe(30000);
    expect(retryDecision(429, "9".repeat(400), 1, 5, now * 1000, 0)).toBe(
      30000,
    );
    expect(retryDecision(503, null, 2, 5, now * 1000, 0)).toBe(1000);
    expect(retryDecision(null, null, 5, 5, now * 1000, 0)).toBeNull();
    expect(retryDecision(400, null, 1, 5, now * 1000, 0)).toBeNull();
  });
});
