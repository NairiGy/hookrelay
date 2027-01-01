import { and, count, desc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { Database } from "./db";
import { burstSteps } from "../burst";
import {
  attempts,
  deliveries,
  events,
  eventSlotBuckets,
  orders,
} from "./schema";
import {
  EVENT_SLOT_REFILL_MS,
  fullEventSlotBucket,
  refillEventSlots,
  type EventSlotAvailability,
  type EventSlotBucket,
} from "../event-slots";
import { orderEvent } from "./event";
import type { DemoScenario } from "./event";
import type { z } from "zod";

export class Conflict extends Error {}
export class Limit extends Error {
  constructor(
    readonly eventSlots: EventSlotAvailability,
    readonly retryAfterSeconds: number,
  ) {
    super("Cooling down — slots refilling...");
  }
}

type EventBody = z.infer<typeof orderEvent>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function readEventSlots(tx: Transaction, sessionId: string) {
  const [stored] = await tx
    .select()
    .from(eventSlotBuckets)
    .where(eq(eventSlotBuckets.sessionId, sessionId));
  const now = Date.now();
  const bucket = refillEventSlots(
    stored
      ? { slots: stored.slots, nextRefillAt: stored.nextRefillAt.getTime() }
      : fullEventSlotBucket,
    now,
  );
  return { bucket, now };
}

function slotAvailability(
  { slots, nextRefillAt }: EventSlotBucket,
  now: number,
): EventSlotAvailability {
  return {
    slots,
    nextRefillInMs: nextRefillAt === null ? null : nextRefillAt - now,
  };
}

export async function accept(
  db: Database,
  sessionId: string,
  key: string,
  input: EventBody,
  scenario: Exclude<DemoScenario, "burst">,
) {
  const [delivery] = await admit(db, sessionId, key, input, scenario);
  if (!delivery) throw new Error("Missing admission result");
  return delivery;
}

export function acceptBurst(
  db: Database,
  sessionId: string,
  key: string,
  input: EventBody,
) {
  return admit(db, sessionId, key, input, "burst");
}

async function admit(
  db: Database,
  sessionId: string,
  key: string,
  input: EventBody,
  scenario: DemoScenario,
) {
  const payload = JSON.stringify(input);
  const planned =
    scenario === "burst"
      ? burstSteps.map((step, index) => ({
          scenario: step.scenario,
          burstIndex: index,
          idempotencyKey: index === 0 ? key : key + "#" + index,
        }))
      : [{ scenario, burstIndex: null, idempotencyKey: key }];
  const size = planned.length;
  const byKey = new Map(planned.map((item) => [item.idempotencyKey, item]));
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sessionId}))`);
    const existing = await tx
      .select({ event: events, delivery: deliveries })
      .from(events)
      .innerJoin(deliveries, eq(deliveries.eventId, events.id))
      .where(
        and(
          eq(events.sessionId, sessionId),
          inArray(events.idempotencyKey, [...byKey.keys()]),
        ),
      )
      .orderBy(events.idempotencyKey);
    if (existing.length) {
      const legacyBurst =
        scenario === "burst" &&
        existing.every(
          ({ event }) =>
            event.scenario === "burst" && event.burstIndex === null,
        );
      if (
        existing.length !== size ||
        existing.some(({ event }) => {
          const expected = byKey.get(event.idempotencyKey);
          return (
            event.payload !== payload ||
            (!legacyBurst &&
              (!expected ||
                event.scenario !== expected.scenario ||
                event.burstIndex !== expected.burstIndex))
          );
        })
      )
        throw new Conflict(
          "Idempotency key already used with a different event",
        );
      return existing.map(({ delivery }) => delivery);
    }
    const { bucket, now } = await readEventSlots(tx, sessionId);
    if (bucket.slots < size) {
      const eventSlots = slotAvailability(bucket, now);
      const waitMs =
        (eventSlots.nextRefillInMs ?? EVENT_SLOT_REFILL_MS) +
        (size - bucket.slots - 1) * EVENT_SLOT_REFILL_MS;
      throw new Limit(eventSlots, Math.ceil(waitMs / 1000));
    }
    const remaining = {
      slots: bucket.slots - size,
      nextRefillAt: new Date(bucket.nextRefillAt ?? now + EVENT_SLOT_REFILL_MS),
    };
    await tx
      .insert(eventSlotBuckets)
      .values({ sessionId, ...remaining })
      .onConflictDoUpdate({
        target: eventSlotBuckets.sessionId,
        set: remaining,
      });
    const inserted = await tx
      .insert(events)
      .values(
        planned.map((item) => ({
          ...item,
          sessionId,
          payload,
        })),
      )
      .returning();
    return tx
      .insert(deliveries)
      .values(
        inserted.map(({ id, burstIndex }) => ({
          sessionId,
          eventId: id,
          availableAt:
            burstIndex === null
              ? undefined
              : new Date(now + (burstSteps[burstIndex]?.delayMs ?? 0)),
        })),
      )
      .returning();
  });
}

export async function replayNew(
  db: Database,
  sessionId: string,
  selected: string,
  key: string,
) {
  const [previous] = await db
    .select({ payload: events.payload })
    .from(deliveries)
    .innerJoin(events, eq(events.id, deliveries.eventId))
    .where(
      and(
        eq(deliveries.sessionId, sessionId),
        eq(deliveries.id, selected),
        inArray(deliveries.status, ["failed", "delivered"]),
      ),
    );
  if (!previous) return undefined;
  const raw: unknown = JSON.parse(previous.payload);
  return accept(
    db,
    sessionId,
    "replay#" + selected + "#" + key,
    orderEvent.parse(raw),
    "normal",
  );
}

export async function replay(db: Database, sessionId: string, id: string) {
  const [delivery] = await db
    .update(deliveries)
    .set({
      run: sql`${deliveries.run} + 1`,
      availableAt: new Date(),
      status: "queued",
      leaseUntil: null,
      reason: null,
    })
    .where(
      and(
        eq(deliveries.id, id),
        eq(deliveries.sessionId, sessionId),
        eq(deliveries.status, "failed"),
        lte(deliveries.run, 4),
      ),
    )
    .returning();
  return delivery;
}

export async function pending(db: Database) {
  const now = new Date();
  return db
    .select({
      id: deliveries.id,
      run: deliveries.run,
      sessionId: deliveries.sessionId,
    })
    .from(deliveries)
    .where(
      or(
        and(
          inArray(deliveries.status, ["queued", "retrying"]),
          lte(deliveries.availableAt, now),
        ),
        and(eq(deliveries.status, "sending"), lte(deliveries.leaseUntil, now)),
      ),
    )
    .orderBy(deliveries.availableAt, deliveries.id)
    .limit(30);
}

export async function snapshot(db: Database, sessionId: string) {
  return db.transaction(
    async (tx) => {
      const rows = await tx
        .select({
          delivery: {
            id: deliveries.id,
            eventId: deliveries.eventId,
            run: deliveries.run,
            status: deliveries.status,
            reason: deliveries.reason,
            failures: deliveries.failures,
            availableAt: deliveries.availableAt,
            createdAt: deliveries.createdAt,
          },
          scenario: events.scenario,
          burstIndex: events.burstIndex,
          payload: events.payload,
        })
        .from(deliveries)
        .innerJoin(events, eq(events.id, deliveries.eventId))
        .where(eq(deliveries.sessionId, sessionId))
        .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
        .limit(20);
      const ids = rows.map(({ delivery }) => delivery.id);
      const history = ids.length
        ? await tx
            .select()
            .from(attempts)
            .where(inArray(attempts.deliveryId, ids))
            .orderBy(attempts.run, attempts.number)
        : [];
      const received = await tx
        .select({
          id: orders.id,
          eventId: orders.eventId,
          sku: orders.sku,
          quantity: orders.quantity,
        })
        .from(orders)
        .innerJoin(events, eq(events.id, orders.eventId))
        .where(eq(events.sessionId, sessionId))
        .orderBy(desc(orders.createdAt));
      const [summary] = await tx
        .select({
          attempts: count(),
          duplicates:
            sql<number>`count(*) filter (where ${attempts.receipt} = 'duplicate')`.mapWith(
              Number,
            ),
        })
        .from(attempts)
        .innerJoin(deliveries, eq(deliveries.id, attempts.deliveryId))
        .where(eq(deliveries.sessionId, sessionId));
      const { bucket, now } = await readEventSlots(tx, sessionId);
      return {
        summary: summary ?? { attempts: 0, duplicates: 0 },
        eventSlots: slotAvailability(bucket, now),
        deliveries: rows.map(({ delivery, scenario, burstIndex, payload }) => ({
          payload,
          ...delivery,
          scenario,
          burstIndex,
          attempts: history.filter(
            (attempt) => attempt.deliveryId === delivery.id,
          ),
        })),
        orders: received,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export async function receive(
  db: Database,
  eventId: string,
  raw: string,
  attemptId?: string,
) {
  return db.transaction(async (tx) => {
    const [event] = await tx
      .select()
      .from(events)
      .where(eq(events.id, eventId));
    if (!event || event.payload !== raw) return null;
    const [attempt] =
      attemptId === undefined
        ? []
        : await tx
            .select({
              id: attempts.id,
              deliveryId: attempts.deliveryId,
              run: attempts.run,
            })
            .from(attempts)
            .innerJoin(deliveries, eq(deliveries.id, attempts.deliveryId))
            .where(
              and(eq(attempts.id, attemptId), eq(deliveries.eventId, eventId)),
            );
    if (attemptId !== undefined && !attempt) return null;
    const value: unknown = JSON.parse(raw);
    const { order } = orderEvent.parse(value);
    const [created] = await tx
      .insert(orders)
      .values({ eventId, ...order })
      .onConflictDoNothing({ target: orders.eventId })
      .returning();
    const [existing] = created
      ? []
      : await tx.select().from(orders).where(eq(orders.eventId, eventId));
    const orderRow = created ?? existing;
    if (!orderRow) throw new Error("Conflicting order was not found");
    if (attempt) {
      // The first result for an attempt is kept if that exact request is redelivered.
      await tx
        .update(attempts)
        .set({ receipt: created ? "created" : "duplicate" })
        .where(
          and(eq(attempts.id, attempt.id), sql`${attempts.receipt} is null`),
        );
    }
    return {
      order: orderRow,
      sessionId: event.sessionId,
      attempt,
      duplicate: !created,
      delay:
        Boolean(created) &&
        (event.scenario === "lost-ack" || event.scenario === "retry-timeout"),
      burst: event.scenario === "burst" || event.burstIndex !== null,
    };
  });
}

export async function claim(
  db: Database,
  id: string,
  run: number,
  headers: (eventId: string, body: string) => Headers,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.id, id), eq(deliveries.run, run)))
      .for("update");
    if (!row || row.status === "failed" || row.status === "delivered")
      return { type: "done" } as const;
    const now = new Date();
    const available =
      row.status === "sending" ? row.leaseUntil : row.availableAt;
    if (available && available > now)
      return { type: "later", at: available.getTime() } as const;
    if (row.status === "sending") {
      await tx
        .update(attempts)
        .set({
          outcome: "interrupted",
          finishedAt: now,
          detail: "Worker stopped before recording the result",
        })
        .where(
          and(
            eq(attempts.deliveryId, id),
            eq(attempts.run, run),
            eq(attempts.outcome, "sending"),
          ),
        );
    }
    const [event] = await tx
      .select()
      .from(events)
      .where(eq(events.id, row.eventId));
    if (!event) throw new Error("Delivery is missing its event");
    const budget = event.scenario === "lost-ack" && run === 1 ? 1 : 5;
    const [previous] = await tx
      .select({ count: count() })
      .from(attempts)
      .where(and(eq(attempts.deliveryId, id), eq(attempts.run, run)));
    const number = (previous?.count ?? 0) + 1;
    if (number > budget) {
      const reason = "Send budget exhausted after worker interruption";
      await tx
        .update(deliveries)
        .set({
          status: "failed",
          leaseUntil: null,
          reason,
          failures: [...row.failures, { run, reason }],
        })
        .where(eq(deliveries.id, id));
      return { type: "done" } as const;
    }
    const signed = headers(event.id, event.payload);
    const [attempt] = await tx
      .insert(attempts)
      .values({
        deliveryId: id,
        run,
        number,
        headers: {
          "x-webhook-id": event.id,
          "x-webhook-timestamp": signed.get("x-webhook-timestamp") ?? "",
          "x-webhook-signature": "[redacted]",
        },
      })
      .returning();
    if (!attempt) throw new Error("Attempt insert did not return a row");
    await tx
      .update(deliveries)
      .set({ status: "sending", leaseUntil: new Date(Date.now() + 15000) })
      .where(eq(deliveries.id, id));
    return {
      type: "send",
      attempt,
      budget,
      body: event.payload,
      signed,
      scenario: event.scenario,
    } as const;
  });
}

export interface AttemptResult {
  outcome: "delivered" | "timeout" | "network" | "http";
  httpStatus: number | null;
  detail: string;
}

export async function finish(
  db: Database,
  id: string,
  run: number,
  attemptId: string,
  result: AttemptResult,
  retryIn: number | null,
  duplicateFirstRun = false,
) {
  return db.transaction(async (tx) => {
    const [delivery] = await tx
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.id, id), eq(deliveries.run, run)))
      .for("update");
    if (delivery?.status !== "sending") return null;
    const [completed] = await tx
      .update(attempts)
      .set({ ...result, finishedAt: new Date() })
      .where(and(eq(attempts.id, attemptId), eq(attempts.outcome, "sending")))
      .returning({ id: attempts.id });
    if (!completed) return null;
    const next = new Date(Date.now() + (retryIn ?? 0));
    if (duplicateFirstRun && run === 1 && result.outcome === "delivered") {
      await tx
        .update(deliveries)
        .set({
          run: 2,
          status: "queued",
          availableAt: next,
          leaseUntil: null,
          reason: null,
        })
        .where(eq(deliveries.id, id));
      return { nextRun: 2 } as const;
    }
    const status =
      result.outcome === "delivered"
        ? "delivered"
        : retryIn === null
          ? "failed"
          : "retrying";
    await tx
      .update(deliveries)
      .set({
        status,
        failures:
          status === "failed"
            ? [...delivery.failures, { run, reason: result.detail }]
            : delivery.failures,
        availableAt: next,
        leaseUntil: null,
        reason: result.outcome === "delivered" ? null : result.detail,
      })
      .where(eq(deliveries.id, id));
    return retryIn === null ? null : { at: next.getTime() };
  });
}
