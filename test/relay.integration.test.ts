import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { attempts, deliveries, events, orders } from "../src/server/schema";
import { makeService } from "../src/server/service";
import {
  accept,
  acceptBurst,
  Limit,
  receive,
  replay,
  replayNew,
  snapshot,
} from "../src/server/store";

const enabled = process.env.RUN_INTEGRATION === "1";
const event = {
  type: "order.created",
  order: { sku: "TEST-ORDER", quantity: 1 },
} as const;
let engine: ReturnType<typeof makeService>;
let mode: "normal" | "redirect" | "transient" | "always-429" = "normal";
let requests = 0;
let redirectMode: RequestRedirect | undefined;

it.skipIf(!enabled)(
  "replay-as-new has its own idempotency namespace per source",
  async () => {
    mode = "normal";
    const owner = randomUUID();
    const key = randomUUID();
    const original = await accept(engine.db, owner, key, event, "normal");
    await engine.enqueue(original);
    await eventually(
      () => snapshot(engine.db, owner),
      (state) => state.deliveries[0]?.status === "delivered",
    );
    const created = await replayNew(engine.db, owner, original.id, key);
    const duplicate = await replayNew(engine.db, owner, original.id, key);
    expect(created?.eventId).toBeTruthy();
    expect(created?.eventId).not.toBe(original.eventId);
    expect(duplicate?.eventId).toBe(created?.eventId);
    if (!created) throw new Error("Replay did not create an event");
    await engine.enqueue(created);
    await eventually(
      () => snapshot(engine.db, owner),
      (state) =>
        state.deliveries.some(
          ({ id, status }) => id === created.id && status === "delivered",
        ),
    );
  },
);

async function eventually<T>(
  read: () => Promise<T>,
  check: (value: T) => boolean,
) {
  for (let count = 0; count < 90; count++) {
    const value = await read();
    if (check(value)) return value;
    await setTimeout(100);
  }
  throw new Error("Delivery never reached expected state");
}

beforeAll(async () => {
  if (!enabled) return;
  const DATABASE_URL = process.env.TEST_DATABASE_URL ?? "";
  const REDIS_URL = process.env.TEST_REDIS_URL ?? "";
  for (const url of [DATABASE_URL, REDIS_URL]) {
    if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
      throw new Error("Integration tests require isolated loopback services");
  }
  engine = makeService(
    {
      DATABASE_URL,
      REDIS_URL,
      APP_ORIGIN: "http://127.0.0.1:3100",
      WEBHOOK_SECRET: "integration-testing-secret",
      QUEUE_PREFIX: "test-" + randomUUID(),
    },
    async (_url, init) => {
      requests++;
      redirectMode = init?.redirect;
      if (mode === "redirect")
        return new Response(null, {
          status: 301,
          headers: { location: "/elsewhere" },
        });
      if (mode === "always-429" || (mode === "transient" && requests < 3))
        return new Response("wait", {
          status: 429,
          headers: { "retry-after": "0" },
        });
      const headers = new Headers(init?.headers);
      const id = headers.get("x-webhook-id");
      const result =
        id && typeof init?.body === "string"
          ? await receive(engine.db, id, init.body)
          : null;
      if (!result) return new Response("Unknown event", { status: 404 });
      if (result.delay)
        await setTimeout(6500, undefined, {
          signal: init?.signal ?? undefined,
        });
      return Response.json({
        orderId: result.order.id,
        duplicate: result.duplicate,
      });
    },
  );
  await eventually(() => engine.healthy(), Boolean);
});
afterAll(async () => {
  if (engine) await engine.close();
});

it.skipIf(!enabled)(
  "summarizes all session attempts and confirmed duplicates beyond the feed limit",
  async () => {
    const owner = randomUUID();
    const otherOwner = randomUUID();
    const fixtures = Array.from({ length: 23 }, (_, index) => ({
      eventId: randomUUID(),
      deliveryId: randomUUID(),
      sessionId: index === 22 ? otherOwner : owner,
      createdAt: new Date(Date.UTC(2020, 0, 1, 0, 0, index)),
    }));
    await engine.db.transaction(async (tx) => {
      await tx.insert(events).values(
        fixtures.map(({ eventId, sessionId, createdAt }) => ({
          id: eventId,
          sessionId,
          createdAt,
          idempotencyKey: eventId,
          payload: JSON.stringify(event),
          scenario: "normal" as const,
        })),
      );
      await tx.insert(deliveries).values(
        fixtures.map(({ eventId, deliveryId, sessionId, createdAt }) => ({
          id: deliveryId,
          eventId,
          sessionId,
          createdAt,
          status: "delivered" as const,
        })),
      );
      await tx.insert(orders).values(
        fixtures.map(({ eventId }) => ({
          eventId,
          ...event.order,
        })),
      );
      await tx.insert(attempts).values([
        ...fixtures.map(({ deliveryId }) => ({
          deliveryId,
          run: 1,
          number: 1,
          outcome: "delivered" as const,
          receipt: "created" as const,
          headers: {},
        })),
        ...[fixtures[0], fixtures[22]].flatMap((fixture) =>
          fixture
            ? [
                {
                  deliveryId: fixture.deliveryId,
                  run: 2,
                  number: 1,
                  outcome: "delivered" as const,
                  receipt: "duplicate" as const,
                  headers: {},
                },
              ]
            : [],
        ),
      ]);
    });
    const state = await snapshot(engine.db, owner);
    expect(state.deliveries).toHaveLength(20);
    expect(state.orders).toHaveLength(22);
    expect(state.summary).toEqual({ attempts: 23, duplicates: 1 });
    expect((await snapshot(engine.db, otherOwner)).summary).toEqual({
      attempts: 2,
      duplicates: 1,
    });
    expect((await snapshot(engine.db, randomUUID())).summary).toEqual({
      attempts: 0,
      duplicates: 0,
    });
  },
);

it.skipIf(!enabled)(
  "recovers a committed enqueue, deduplicates submissions and one lost-ack replay",
  async () => {
    mode = "normal";
    const owner = randomUUID();
    const key = randomUUID();
    const [delivery, duplicate] = await Promise.all([
      accept(engine.db, owner, key, event, "lost-ack"),
      accept(engine.db, owner, key, event, "lost-ack"),
    ]);
    expect(delivery.id).toBe(duplicate.id);
    await expect(
      accept(
        engine.db,
        owner,
        key,
        { ...event, order: { ...event.order, quantity: 2 } },
        "lost-ack",
      ),
    ).rejects.toThrow("different event");
    expect((await snapshot(engine.db, owner)).deliveries[0]?.status).toBe(
      "queued",
    );
    const failingEnqueue = vi
      .spyOn(engine, "enqueue")
      .mockRejectedValueOnce(new Error("producer unavailable after commit"));
    await expect(
      engine.enqueue({ id: delivery.id, run: delivery.run, sessionId: owner }),
    ).rejects.toThrow("producer unavailable after commit");
    failingEnqueue.mockRestore();
    await Promise.all([engine.recover(), engine.recover()]);
    const failed = await eventually(
      () => snapshot(engine.db, owner),
      (state) => state.deliveries[0]?.status === "failed",
    );
    expect(failed.orders).toHaveLength(1);
    expect(failed.deliveries[0]).not.toHaveProperty("sessionId");
    expect(
      failed.deliveries[0]?.attempts.map(({ outcome, httpStatus }) => [
        outcome,
        httpStatus,
      ]),
    ).toEqual([["timeout", null]]);
    const replays = await Promise.all([
      replay(engine.db, owner, delivery.id),
      replay(engine.db, owner, delivery.id),
    ]);
    expect(replays.filter(Boolean)).toHaveLength(1);
    await engine.recover();
    const repaired = await eventually(
      () => snapshot(engine.db, owner),
      (state) => state.deliveries[0]?.status === "delivered",
    );
    expect(repaired.orders.map(({ id }) => id)).toEqual(
      failed.orders.map(({ id }) => id),
    );
    expect(repaired.deliveries[0]?.failures).toEqual([
      { run: 1, reason: "No acknowledgment within 5 seconds" },
    ]);
    expect(
      repaired.deliveries[0]?.attempts.map(({ run, outcome }) => [
        run,
        outcome,
      ]),
    ).toEqual([
      [1, "timeout"],
      [2, "delivered"],
    ]);
    expect(
      new Set(repaired.deliveries[0]?.attempts.map(({ id }) => id)).size,
    ).toBe(2);
    expect((await snapshot(engine.db, randomUUID())).orders).toHaveLength(0);
  },
);

it.skipIf(!enabled)(
  "treats a redirect as a terminal response without following it",
  async () => {
    mode = "redirect";
    requests = 0;
    const owner = randomUUID();
    const delivery = await accept(
      engine.db,
      owner,
      randomUUID(),
      event,
      "normal",
    );
    await engine.enqueue({ id: delivery.id, run: 1, sessionId: owner });
    const result = await eventually(
      () => snapshot(engine.db, owner),
      (state) => state.deliveries[0]?.status === "failed",
    );
    expect(
      result.deliveries[0]?.attempts.map(({ httpStatus }) => httpStatus),
    ).toEqual([301]);
    expect(redirectMode).toBe("manual");
    expect(requests).toBe(1);
  },
);

it.skipIf(!enabled)(
  "reschedules the same run for two 429s and records the eventual acknowledgment",
  async () => {
    mode = "transient";
    requests = 0;
    const owner = randomUUID();
    const delivery = await accept(
      engine.db,
      owner,
      randomUUID(),
      event,
      "normal",
    );
    await engine.enqueue({ id: delivery.id, run: 1, sessionId: owner });
    const result = await eventually(
      () => snapshot(engine.db, owner),
      (state) => state.deliveries[0]?.status === "delivered",
    );
    expect(
      result.deliveries[0]?.attempts.map(({ run, httpStatus }) => [
        run,
        httpStatus,
      ]),
    ).toEqual([
      [1, 429],
      [1, 429],
      [1, 200],
    ]);
    expect(result.orders).toHaveLength(1);
  },
);

it.skipIf(!enabled)(
  "exhausts the ordinary budget after exactly five HTTP sends",
  async () => {
    mode = "always-429";
    requests = 0;
    const owner = randomUUID();
    const delivery = await accept(
      engine.db,
      owner,
      randomUUID(),
      event,
      "normal",
    );
    await engine.enqueue({ id: delivery.id, run: 1, sessionId: owner });
    const result = await eventually(
      () => snapshot(engine.db, owner),
      (state) => state.deliveries[0]?.status === "failed",
    );
    expect(requests).toBe(5);
    expect(result.deliveries[0]?.attempts).toHaveLength(5);
    expect(result.deliveries[0]?.reason).toMatch(/HTTP 429/);
    expect(result.orders).toHaveLength(0);
  },
);

it.skipIf(!enabled)(
  "refills event slots and admits a burst only when five are available",
  async () => {
    const owner = randomUUID();
    const started = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(started);
    try {
      const first = await acceptBurst(engine.db, owner, "first", event);
      expect(first).toHaveLength(5);
      expect(
        first.map(({ availableAt }) => availableAt.getTime() - started),
      ).toEqual([0, 140, 310, 460, 690]);
      const batch = (await snapshot(engine.db, owner)).deliveries.sort(
        (a, b) => (a.burstIndex ?? -1) - (b.burstIndex ?? -1),
      );
      expect(
        batch.map(({ burstIndex, scenario }) => [burstIndex, scenario]),
      ).toEqual([
        [0, "normal"],
        [1, "duplicate"],
        [2, "normal"],
        [3, "retry-timeout"],
        [4, "normal"],
      ]);
      await expect(
        accept(engine.db, owner, "first", event, "normal"),
      ).rejects.toThrow("different event");
      const submissions = await Promise.allSettled(
        Array.from({ length: 6 }, (_, index) =>
          acceptBurst(engine.db, owner, "concurrent-" + index, event),
        ),
      );
      expect(
        submissions.filter(({ status }) => status === "fulfilled"),
      ).toHaveLength(5);
      const rejected = submissions.find(({ status }) => status === "rejected");
      if (rejected?.status !== "rejected")
        throw new Error("Expected rejection");
      expect(rejected.reason).toBeInstanceOf(Limit);
      expect((await snapshot(engine.db, owner)).eventSlots).toEqual({
        slots: 0,
        nextRefillInMs: 2000,
      });

      const duplicate = await acceptBurst(engine.db, owner, "first", event);
      expect(duplicate.map(({ id }) => id)).toEqual(first.map(({ id }) => id));
      clock.mockReturnValue(started + 1999);
      await expect(
        accept(engine.db, owner, "after-refill", event, "normal"),
      ).rejects.toBeInstanceOf(Limit);
      clock.mockReturnValue(started + 2000);
      await expect(
        accept(engine.db, owner, "after-refill", event, "normal"),
      ).resolves.toHaveProperty("id");

      clock.mockReturnValue(started + 11999);
      await expect(
        acceptBurst(engine.db, owner, "after-burst-refill", event),
      ).rejects.toBeInstanceOf(Limit);
      expect((await snapshot(engine.db, owner)).eventSlots.slots).toBe(4);
      clock.mockReturnValue(started + 12000);
      await expect(
        acceptBurst(engine.db, owner, "after-burst-refill", event),
      ).resolves.toHaveLength(5);
      clock.mockReturnValue(started + 120000);
      expect((await snapshot(engine.db, owner)).eventSlots).toEqual({
        slots: 30,
        nextRefillInMs: null,
      });
    } finally {
      clock.mockRestore();
      // The browser suite uses the same database and recovers queued deliveries.
      await engine.db
        .update(deliveries)
        .set({ status: "failed" })
        .where(eq(deliveries.sessionId, owner));
    }
  },
);
